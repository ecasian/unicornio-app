# Respaldo nocturno de la base de production a Cloudflare R2 (servicio cron de Railway).
# El cliente de PostgreSQL debe ser de la misma versión mayor o más nueva que el servidor (18).
FROM postgres:18-alpine
RUN apk add --no-cache aws-cli
COPY respaldar.sh /usr/local/bin/respaldar.sh
RUN chmod +x /usr/local/bin/respaldar.sh
CMD ["/usr/local/bin/respaldar.sh"]
