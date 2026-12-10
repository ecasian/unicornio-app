#!/bin/sh
# Respalda la base con pg_dump (formato custom, comprimido), comprueba que el archivo se pueda leer con
# pg_restore y lo sube a un bucket privado de Cloudflare R2. Nunca imprime credenciales.
# Variables: DATABASE_URL, BASE_ESPERADA (el nombre de la base; si no coincide, aborta), R2_BUCKET,
# R2_ENDPOINT (https://<cuenta>.r2.cloudflarestorage.com), AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY y,
# opcional, R2_PREFIJO (carpeta dentro del bucket; produccion por defecto).
set -eu

for variable in DATABASE_URL BASE_ESPERADA R2_BUCKET R2_ENDPOINT AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
  eval "valor=\${$variable:-}"
  if [ -z "$valor" ]; then echo "Falta la variable $variable; no se hizo el respaldo." >&2; exit 1; fi
done

# El nombre de la base es lo que sigue a la última diagonal de la URL, sin parámetros.
base="${DATABASE_URL##*/}"
base="${base%%\?*}"
if [ "$base" != "$BASE_ESPERADA" ]; then
  echo "La base es «$base» y se esperaba «$BASE_ESPERADA»; no se hizo el respaldo." >&2
  exit 1
fi

fecha="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
prefijo="${R2_PREFIJO:-produccion}"
archivo="/tmp/${base}_${fecha}.dump"
destino="s3://${R2_BUCKET}/${prefijo}/${base}_${fecha}.dump"

echo "Respaldando ${base}…"
pg_dump --format=custom --no-owner --no-acl --file="$archivo" "$DATABASE_URL"
pg_restore --list "$archivo" > /dev/null
tamano="$(du -h "$archivo" | cut -f1)"

# R2 es compatible con S3; región «auto» y sumas de verificación solo cuando se piden.
export AWS_DEFAULT_REGION=auto AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
aws s3 cp "$archivo" "$destino" --endpoint-url "$R2_ENDPOINT" --only-show-errors
rm -f "$archivo"
echo "Respaldo subido: ${prefijo}/${base}_${fecha}.dump (${tamano})."
