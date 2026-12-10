# Respaldos de la base a Cloudflare R2

Servicio cron de Railway (production) que cada noche respalda la base con `pg_dump` y sube el archivo a un
bucket privado de R2. El archivo se valida con `pg_restore --list` antes de subirlo.

## Variables del servicio

| Variable | Valor |
| --- | --- |
| `DATABASE_URL` | `${{Backend-Prod.DATABASE_URL}}` (la misma base del backend) |
| `BASE_ESPERADA` | `unicornio_produccion` (si la URL apunta a otra base, aborta) |
| `R2_BUCKET` | nombre del bucket |
| `R2_ENDPOINT` | `https://<id de cuenta>.r2.cloudflarestorage.com` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | token de R2 con lectura y escritura solo en ese bucket |
| `R2_PREFIJO` | opcional; carpeta dentro del bucket (`produccion` por defecto) |

Las llaves las captura el dueño directamente en Railway. La antigüedad de los respaldos se controla con una
regla de ciclo de vida en el bucket (por ejemplo, borrar a los 30 días).

## Restaurar

Descarga el `.dump` del bucket y restáuralo en una base vacía:

```
pg_restore --no-owner --no-acl --dbname "<URL de la base destino>" unicornio_produccion_<fecha>.dump
```

Nunca restaures sobre la base de production sin decidirlo antes: se pierde lo registrado después del respaldo.
