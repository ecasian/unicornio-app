/** Folio visible de una venta: <terminal>-<consecutivo de 6 dígitos>. */
export function formatoFolio(terminalId: number, consecutivo: number): string {
  return `${terminalId}-${String(consecutivo).padStart(6, '0')}`;
}
