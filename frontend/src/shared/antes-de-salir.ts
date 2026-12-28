type Proteccion = (accion: () => void) => void;
let proteccion: Proteccion | null = null;

/** La pantalla con una captura abierta decide si pregunta antes de una acción que la cerraría. */
export function protegerSalidas(nueva: Proteccion): () => void {
  proteccion = nueva;
  return () => { if (proteccion === nueva) proteccion = null; };
}

/** Para acciones fuera de esa pantalla que no empiezan navegando, como cerrar sesión. */
export const antesDeSalir: Proteccion = (accion) => { if (proteccion) proteccion(accion); else accion(); };
