-- Corrección versionada de cierres de sucursal. Un cierre confirmado nunca se
-- edita: la corrección crea otro reporte CONFIRMADO que referencia al anterior,
-- y el anterior pasa a SUSTITUIDO conservando sus detalles y quién lo confirmó.
ALTER TYPE "EstadoInventarioSucursal" ADD VALUE 'SUSTITUIDO';
