import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TipoDescuentoCompra, TipoMovimientoInsumo, TipoMovimientoMateriaPrima, UnidadCompra } from '@prisma/client';
import { PrismaService } from '../../db/prisma.service.js';
import { recordMutationSucceededInTransaction } from '../autenticacion/audit-transaction.js';
import type { AuthenticatedUser } from '../autenticacion/auth.security.js';
import { lockInsumos, saldosInsumos } from '../insumos/insumos.service.js';
import { DEFAULT_BUSINESS_TIMEZONE, resolveBusinessDate } from '../produccion/business-date.js';
import { DIAS_AGRUPACION_DIARIA, DIAS_MAXIMOS_REPORTE, diasEntre, periodosDelRango } from '../reportes/reporte-ventas.service.js';
import { aUnidadDeMateria, lockMateriasPrimas } from './materias-primas.ledger.js';
import type { ActualizarMateriaPrimaDto, CrearMateriaPrimaDto, RegistrarCompraDto } from './dto.js';

/** Una compra puede registrarse hasta este número de días después de hecha. */
export const DIAS_ATRAS_COMPRA = 366;
/** Tope de compras en pantalla y en el PDF (el Excel las incluye todas). */
export const TOPE_COMPRAS_PANTALLA = 500;

export type FiltrosCompras = { desde: string; hasta: string; producto?: string; proveedor?: string; registroId?: number };

const CERO = new Prisma.Decimal(0);
const dinero = (valor: Prisma.Decimal) => valor.toFixed(2);
const aFecha = (fecha: string) => new Date(`${fecha}T00:00:00Z`);
const deFecha = (fecha: Date) => fecha.toISOString().slice(0, 10);
const fechaValida = (fecha: string) => !Number.isNaN(Date.parse(`${fecha}T00:00:00Z`)) && deFecha(aFecha(fecha)) === fecha;
const sumarDias = (fecha: string, dias: number) => deFecha(new Date(aFecha(fecha).getTime() + dias * 86_400_000));

const selectMateria = { id: true, nombre: true, unidad: true, activo: true, createdAt: true, updatedAt: true } as const;

const selectCompra = {
  id: true, fecha: true, proveedor: true, nota: true, materiaPrimaId: true, insumoId: true, nombreProducto: true,
  cantidad: true, unidad: true, precioUnitario: true, subtotal: true, descuentoTipo: true, descuentoValor: true, descuento: true, total: true,
  createdAt: true, actor: { select: { id: true, nombre: true } },
  cancelacion: { select: { motivo: true, createdAt: true, actor: { select: { nombre: true } } } },
} satisfies Prisma.CompraSelect;
type CompraFila = Prisma.CompraGetPayload<{ select: typeof selectCompra }>;

export const claveProducto = (c: { materiaPrimaId: number | null; insumoId: number | null }) => (c.insumoId ? `insumo-${c.insumoId}` : `materia-${c.materiaPrimaId}`);

function errorNombre(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Ya existe una materia prima con ese nombre');
  throw error;
}

/** Subtotal, descuento y total de una compra (precio por unidad); el descuento no puede exceder el subtotal. */
export function calcularMontos(cantidad: Prisma.Decimal.Value, precioUnitario: Prisma.Decimal.Value, descuentoTipo?: TipoDescuentoCompra | null, descuentoValor?: Prisma.Decimal.Value | null) {
  const subtotal = new Prisma.Decimal(cantidad).mul(precioUnitario).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (!descuentoTipo !== (descuentoValor === undefined || descuentoValor === null)) throw new BadRequestException('Indica el tipo y el valor del descuento');
  let descuento = CERO;
  if (descuentoTipo === TipoDescuentoCompra.PORCENTAJE) {
    const porcentaje = new Prisma.Decimal(descuentoValor!);
    if (porcentaje.gt(100)) throw new BadRequestException('El descuento no puede ser mayor a 100 %');
    descuento = subtotal.mul(porcentaje).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  } else if (descuentoTipo === TipoDescuentoCompra.MONTO) {
    descuento = new Prisma.Decimal(descuentoValor!);
    if (descuento.gt(subtotal)) throw new BadRequestException('El descuento no puede ser mayor al importe de la compra');
  }
  return { subtotal, descuento, total: subtotal.sub(descuento) };
}

const filaCompra = (c: CompraFila) => ({
  id: c.id, fecha: deFecha(c.fecha), proveedor: c.proveedor, nota: c.nota, producto: c.nombreProducto, clave: claveProducto(c),
  tipo: c.insumoId ? 'INSUMO' as const : 'MATERIA_PRIMA' as const,
  cantidad: c.cantidad.toString(), unidad: c.unidad, precioUnitario: c.precioUnitario.toString(),
  subtotal: dinero(c.subtotal), descuentoTipo: c.descuentoTipo, descuentoValor: c.descuentoValor?.toString() ?? null, descuento: dinero(c.descuento), total: dinero(c.total),
  registro: c.actor.nombre, registradaAt: c.createdAt,
  cancelacion: c.cancelacion ? { motivo: c.cancelacion.motivo, actor: c.cancelacion.actor.nombre, canceladaAt: c.cancelacion.createdAt } : null,
});
export type CompraReporte = ReturnType<typeof filaCompra>;

/**
 * Compras de materias primas e insumos, solo para administradores. Las compras no se modifican ni se
 * borran: se cancelan con motivo. La compra de un insumo suma sus piezas al inventario de insumos de
 * producción y la de una materia prima suma al inventario de materias primas; su cancelación lo regresa.
 */
@Injectable()
export class ComprasService {
  private readonly timezone: string;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.timezone = config.get<string>('BUSINESS_TIMEZONE')?.trim() || DEFAULT_BUSINESS_TIMEZONE;
  }

  // ---- Materias primas -----------------------------------------------------------------------

  listarMaterias() {
    return this.prisma.materiaPrima.findMany({ select: selectMateria, orderBy: [{ activo: 'desc' }, { nombre: 'asc' }] });
  }

  async crearMateria(data: CrearMateriaPrimaDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const materia = await tx.materiaPrima.create({ data: { nombre: data.nombre, unidad: data.unidad }, select: selectMateria });
        await recordMutationSucceededInTransaction(tx);
        return materia;
      });
    } catch (error) { errorNombre(error); }
  }

  async actualizarMateria(id: number, data: ActualizarMateriaPrimaDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const actual = await tx.materiaPrima.findUnique({ where: { id }, select: { unidad: true } });
        if (!actual) throw new NotFoundException('La materia prima no existe');
        // Su inventario se lleva en esa unidad: no cambia cuando ya tiene movimientos.
        if (data.unidad !== undefined && data.unidad !== actual.unidad && (await tx.movimientoMateriaPrima.count({ where: { materiaPrimaId: id } }))) {
          throw new ConflictException('La materia prima ya tiene inventario; su unidad no se puede cambiar');
        }
        const materia = await tx.materiaPrima.update({
          where: { id }, select: selectMateria,
          data: {
            ...(data.nombre !== undefined ? { nombre: data.nombre } : {}),
            ...(data.unidad !== undefined ? { unidad: data.unidad } : {}),
            ...(data.activo !== undefined ? { activo: data.activo } : {}),
          },
        });
        await recordMutationSucceededInTransaction(tx);
        return materia;
      });
    } catch (error) { errorNombre(error); }
  }

  // ---- Compras -------------------------------------------------------------------------------

  hoy(now = new Date()) {
    return resolveBusinessDate(undefined, this.timezone, now, 'today').fecha;
  }

  /** Productos para el selector (materias primas e insumos), proveedores ya usados y quién ha registrado. */
  async opciones(now = new Date()) {
    const [materias, insumos, proveedores, registros] = await Promise.all([
      this.prisma.materiaPrima.findMany({ select: { id: true, nombre: true, unidad: true, activo: true }, orderBy: { nombre: 'asc' } }),
      // Hielitos, cereales y extras no se compran aquí: no llevan inventario en producción.
      this.prisma.insumo.findMany({ where: { clase: 'INSUMO' }, select: { id: true, nombre: true, activo: true }, orderBy: { nombre: 'asc' } }),
      this.prisma.compra.groupBy({ by: ['proveedor'], orderBy: { proveedor: 'asc' } }),
      this.prisma.compra.groupBy({ by: ['actorUsuarioId'] }),
    ]);
    const personas = registros.length
      ? await this.prisma.usuarioInterno.findMany({ where: { id: { in: registros.map((r) => r.actorUsuarioId) } }, select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } })
      : [];
    return {
      hoy: this.hoy(now), timezone: this.timezone,
      productos: [
        ...materias.map((m) => ({ clave: `materia-${m.id}`, tipo: 'MATERIA_PRIMA' as const, id: m.id, nombre: m.nombre, unidad: m.unidad, activo: m.activo })),
        ...insumos.map((i) => ({ clave: `insumo-${i.id}`, tipo: 'INSUMO' as const, id: i.id, nombre: i.nombre, unidad: UnidadCompra.PIEZA, activo: i.activo })),
      ],
      // Un proveedor escrito con distintas mayúsculas aparece una sola vez.
      proveedores: [...new Map(proveedores.map((p) => [p.proveedor.toLocaleLowerCase('es-MX'), p.proveedor] as const)).values()],
      registros: personas,
    };
  }

  async registrar(data: RegistrarCompraDto, actor: AuthenticatedUser, now = new Date()) {
    if (Boolean(data.materiaPrimaId) === Boolean(data.insumoId)) throw new BadRequestException('Elige un producto: una materia prima o un insumo');
    if (!fechaValida(data.fecha)) throw new BadRequestException('La fecha no existe');
    const hoy = this.hoy(now);
    if (data.fecha > hoy) throw new BadRequestException('La fecha de la compra no puede ser futura');
    if (data.fecha < sumarDias(hoy, -DIAS_ATRAS_COMPRA)) throw new BadRequestException('La compra no puede tener más de un año');
    const montos = calcularMontos(data.cantidad, data.precioUnitario, data.descuentoTipo, data.descuentoValor);
    const nota = data.nota?.trim() || null;

    return this.prisma.$transaction(async (tx) => {
      let nombreProducto: string;
      let cantidadInventario: Prisma.Decimal | null = null;
      if (data.insumoId) {
        if (data.unidad !== UnidadCompra.PIEZA || !Number.isInteger(data.cantidad)) throw new BadRequestException('Los insumos se compran en piezas enteras');
        await lockInsumos(tx);
        const insumo = await tx.insumo.findUnique({ where: { id: data.insumoId }, select: { nombre: true, activo: true, clase: true } });
        if (!insumo?.activo) throw new BadRequestException('El insumo no existe o está inactivo');
        if (insumo.clase !== 'INSUMO') throw new BadRequestException('Los hielitos, cereales y extras no se registran en Compras');
        if (!(await tx.conteoInsumoProduccion.count())) throw new ConflictException('Primero registra el conteo inicial de insumos en Producción → Insumos');
        nombreProducto = insumo.nombre;
      } else {
        await lockMateriasPrimas(tx);
        const materia = await tx.materiaPrima.findUnique({ where: { id: data.materiaPrimaId }, select: { nombre: true, activo: true, unidad: true } });
        if (!materia?.activo) throw new BadRequestException('La materia prima no existe o está inactiva');
        nombreProducto = materia.nombre;
        cantidadInventario = aUnidadDeMateria(data.cantidad, data.unidad, materia.unidad);
      }
      const compra = await tx.compra.create({
        select: selectCompra,
        data: {
          fecha: aFecha(data.fecha), proveedor: data.proveedor, nota, materiaPrimaId: data.materiaPrimaId ?? null, insumoId: data.insumoId ?? null, nombreProducto,
          cantidad: new Prisma.Decimal(data.cantidad), unidad: data.unidad, precioUnitario: new Prisma.Decimal(data.precioUnitario),
          subtotal: montos.subtotal, descuentoTipo: data.descuentoTipo ?? null, descuentoValor: data.descuentoTipo ? new Prisma.Decimal(data.descuentoValor!) : null,
          descuento: montos.descuento, total: montos.total, actorUsuarioId: actor.id,
        },
      });
      if (data.insumoId) {
        await tx.movimientoInsumoProduccion.create({
          data: { insumoId: data.insumoId, tipo: TipoMovimientoInsumo.COMPRA, piezas: data.cantidad, nota: `Compra a ${data.proveedor}`, compraId: compra.id, actorUsuarioId: actor.id },
        });
      } else if (cantidadInventario?.gt(0)) {
        await tx.movimientoMateriaPrima.create({
          data: { materiaPrimaId: data.materiaPrimaId!, tipo: TipoMovimientoMateriaPrima.COMPRA, cantidad: cantidadInventario, nota: `Compra a ${data.proveedor}`, compraId: compra.id, actorUsuarioId: actor.id },
        });
      }
      await recordMutationSucceededInTransaction(tx);
      return filaCompra(compra);
    });
  }

  /**
   * Cancela una compra con motivo. La de un insumo regresa sus piezas, si siguen en producción; la de una materia
   * prima resta lo que sumó (su saldo puede quedar negativo, como con el consumo).
   */
  async cancelar(id: number, motivo: string, actor: AuthenticatedUser) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const compra = await tx.compra.findUnique({ where: { id }, select: { id: true, insumoId: true, cantidad: true, nombreProducto: true, cancelacion: { select: { id: true } } } });
        if (!compra) throw new NotFoundException('La compra no existe');
        if (compra.cancelacion) throw new ConflictException('La compra ya está cancelada');
        if (compra.insumoId) {
          await lockInsumos(tx);
          const piezas = compra.cantidad.toNumber();
          const saldo = (await saldosInsumos(tx, [compra.insumoId])).get(compra.insumoId) ?? 0;
          if (saldo < piezas) throw new ConflictException(`En producción quedan ${saldo} piezas de ${compra.nombreProducto} y la compra suma ${piezas}; no se puede cancelar sin dejar el inventario negativo`);
          await tx.movimientoInsumoProduccion.create({
            data: { insumoId: compra.insumoId, tipo: TipoMovimientoInsumo.CANCELACION_COMPRA, piezas: -piezas, nota: `Compra cancelada: ${motivo}`, compraId: compra.id, actorUsuarioId: actor.id },
          });
        }
        await lockMateriasPrimas(tx);
        const sumado = await tx.movimientoMateriaPrima.findFirst({ where: { compraId: compra.id, tipo: TipoMovimientoMateriaPrima.COMPRA }, select: { materiaPrimaId: true, cantidad: true } });
        if (sumado) {
          await tx.movimientoMateriaPrima.create({
            data: { materiaPrimaId: sumado.materiaPrimaId, tipo: TipoMovimientoMateriaPrima.CANCELACION_COMPRA, cantidad: sumado.cantidad.neg(), nota: `Compra cancelada: ${motivo}`, compraId: compra.id, actorUsuarioId: actor.id },
          });
        }
        await tx.cancelacionCompra.create({ data: { compraId: compra.id, motivo, actorUsuarioId: actor.id } });
        await recordMutationSucceededInTransaction(tx);
        return filaCompra(await tx.compra.findUniqueOrThrow({ where: { id }, select: selectCompra }));
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('La compra ya está cancelada');
      throw error;
    }
  }

  // ---- Reporte -------------------------------------------------------------------------------

  rango(f: Pick<FiltrosCompras, 'desde' | 'hasta'>) {
    if (!fechaValida(f.desde)) throw new BadRequestException('La fecha inicial no existe');
    if (!fechaValida(f.hasta)) throw new BadRequestException('La fecha final no existe');
    const dias = diasEntre(f.desde, f.hasta);
    if (dias < 1) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final');
    if (dias > DIAS_MAXIMOS_REPORTE) throw new BadRequestException('El reporte abarca máximo un año (366 días)');
    return { desde: f.desde, hasta: f.hasta, dias, agrupacion: dias <= DIAS_AGRUPACION_DIARIA ? 'DIA' as const : 'MES' as const };
  }

  private where(f: FiltrosCompras): Prisma.CompraWhereInput {
    const [tipo, id] = f.producto?.split('-') ?? [];
    return {
      fecha: { gte: aFecha(f.desde), lte: aFecha(f.hasta) },
      ...(tipo === 'materia' ? { materiaPrimaId: Number(id) } : tipo === 'insumo' ? { insumoId: Number(id) } : {}),
      ...(f.proveedor ? { proveedor: { equals: f.proveedor, mode: 'insensitive' as const } } : {}),
      ...(f.registroId ? { actorUsuarioId: f.registroId } : {}),
    };
  }

  /** Todas las compras del periodo (también las canceladas), de la más reciente a la más antigua. */
  async lista(f: FiltrosCompras) {
    this.rango(f);
    const filas = await this.prisma.compra.findMany({ where: this.where(f), select: selectCompra, orderBy: [{ fecha: 'desc' }, { id: 'desc' }] });
    return filas.map(filaCompra);
  }

  async reporte(f: FiltrosCompras) {
    const r = this.rango(f);
    const compras = await this.lista(f);
    const validas = compras.filter((c) => !c.cancelacion);
    const canceladas = compras.filter((c) => c.cancelacion);
    const suma = (lista: CompraReporte[], campo: 'total' | 'descuento') => lista.reduce((acc, c) => acc.add(c[campo]), CERO);

    // Por producto y unidad: la misma materia prima puede comprarse en kilos y en gramos.
    const productos = new Map<string, { clave: string; nombre: string; tipo: CompraReporte['tipo']; unidad: UnidadCompra; compras: number; cantidad: Prisma.Decimal; total: Prisma.Decimal }>();
    for (const c of validas) {
      const llave = `${c.clave}|${c.unidad}`;
      const fila = productos.get(llave) ?? { clave: c.clave, nombre: c.producto, tipo: c.tipo, unidad: c.unidad, compras: 0, cantidad: CERO, total: CERO };
      fila.compras += 1; fila.cantidad = fila.cantidad.add(c.cantidad); fila.total = fila.total.add(c.total);
      productos.set(llave, fila);
    }
    // Mismo proveedor sin distinguir mayúsculas; se muestra como se capturó la primera vez.
    const proveedores = new Map<string, { proveedor: string; compras: number; total: Prisma.Decimal }>();
    for (const c of [...validas].reverse()) {
      const llave = c.proveedor.toLocaleLowerCase('es-MX');
      const fila = proveedores.get(llave) ?? { proveedor: c.proveedor, compras: 0, total: CERO };
      fila.compras += 1; fila.total = fila.total.add(c.total);
      proveedores.set(llave, fila);
    }
    const periodoDe = (fecha: string) => (r.agrupacion === 'DIA' ? fecha : `${fecha.slice(0, 8)}01`);
    const periodos = new Map(periodosDelRango(r.desde, r.hasta, r.agrupacion).map((p) => [p, { periodo: p, compras: 0, total: CERO }]));
    for (const c of validas) {
      const fila = periodos.get(periodoDe(c.fecha));
      if (fila) { fila.compras += 1; fila.total = fila.total.add(c.total); }
    }

    const [tipo, id] = f.producto?.split('-') ?? [];
    const producto = tipo === 'materia'
      ? await this.prisma.materiaPrima.findUnique({ where: { id: Number(id) }, select: { nombre: true } })
      : tipo === 'insumo' ? await this.prisma.insumo.findUnique({ where: { id: Number(id) }, select: { nombre: true } }) : null;
    const registro = f.registroId ? await this.prisma.usuarioInterno.findUnique({ where: { id: f.registroId }, select: { id: true, nombre: true } }) : null;

    return {
      filtros: {
        ...r, timezone: this.timezone,
        producto: f.producto ? { clave: f.producto, nombre: producto?.nombre ?? 'Producto inexistente' } : null,
        proveedor: f.proveedor ?? null, registro,
      },
      resumen: {
        total: dinero(suma(validas, 'total')), compras: validas.length, descuentos: dinero(suma(validas, 'descuento')),
        canceladas: { compras: canceladas.length, total: dinero(suma(canceladas, 'total')) },
      },
      porProducto: [...productos.values()]
        .sort((a, b) => b.total.comparedTo(a.total) || a.nombre.localeCompare(b.nombre, 'es'))
        .map((p) => ({ ...p, cantidad: p.cantidad.toString(), total: dinero(p.total), precioPromedio: p.total.div(p.cantidad).toDecimalPlaces(4).toString() })),
      porProveedor: [...proveedores.values()].sort((a, b) => b.total.comparedTo(a.total)).map((p) => ({ ...p, total: dinero(p.total) })),
      porPeriodo: [...periodos.values()].map((p) => ({ ...p, total: dinero(p.total) })),
      compras: { total: compras.length, truncado: compras.length > TOPE_COMPRAS_PANTALLA, lista: compras.slice(0, TOPE_COMPRAS_PANTALLA) },
    };
  }
}
