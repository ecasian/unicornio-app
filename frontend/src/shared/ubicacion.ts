import type { AuthUser } from './api/auth';

/** Lectura del GPS del celular. Se envía al servidor solo para calcular la distancia; no se guarda. */
export type Ubicacion = { latitud: number; longitud: number; precision: number };

/** El administrador general opera desde cualquier lugar; el resto debe estar en la sucursal o en producción. */
export const requiereUbicacion = (user?: AuthUser) => !user?.roles?.includes('ADMIN_GENERAL');

const MENSAJES: Record<number, string> = {
  1: 'Sin permiso de ubicación no se puede continuar. Permite la ubicación para esta página en tu navegador y vuelve a intentarlo.',
  2: 'No pudimos obtener tu ubicación. Activa el GPS o la ubicación precisa del celular y vuelve a intentarlo.',
  3: 'La ubicación tardó demasiado. Acércate a la entrada o a una ventana y vuelve a intentarlo.',
};

export function leerUbicacion(): Promise<Ubicacion> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Este navegador no permite obtener la ubicación. Usa Chrome o Safari actualizados.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitud: coords.latitude, longitud: coords.longitude, precision: coords.accuracy }),
      (error) => reject(new Error(MENSAJES[error.code] ?? MENSAJES[2])),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}

/** Devuelve la ubicación solo cuando el usuario la necesita; el servidor decide si está dentro del radio. */
export async function ubicacionSiRequiere(user?: AuthUser): Promise<Ubicacion | undefined> {
  return requiereUbicacion(user) ? leerUbicacion() : undefined;
}
