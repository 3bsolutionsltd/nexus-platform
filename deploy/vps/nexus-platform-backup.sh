#!/bin/sh
set -eu

ROOT_DIR=${NEXUS_ROOT_DIR:-/opt/nexus-platform}
ENV_FILE=${NEXUS_ENV_FILE:-$ROOT_DIR/deploy/vps/.env}
BACKUP_DIR=${NEXUS_BACKUP_DIR:-/var/backups/nexus-platform}
COMPOSE_FILE=$ROOT_DIR/deploy/vps/docker-compose.yml
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_NAME="nexus-${STAMP}.dump"
TEMP_BACKUP="$BACKUP_DIR/.${BACKUP_NAME}.tmp"
BACKUP_PATH="$BACKUP_DIR/$BACKUP_NAME"
METADATA_PATH="$BACKUP_DIR/$BACKUP_NAME.json"

if [ ! -r "$ENV_FILE" ]; then
  echo "Backup failed: environment file is not readable: $ENV_FILE" >&2
  exit 1
fi

umask 077
mkdir -p "$BACKUP_DIR"
trap 'rm -f "$TEMP_BACKUP" "$METADATA_PATH.tmp"' EXIT

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres \
  sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --format=custom --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  > "$TEMP_BACKUP"

if [ ! -s "$TEMP_BACKUP" ]; then
  echo "Backup failed: pg_dump produced an empty dump" >&2
  exit 1
fi

MIGRATION_VERSION=$(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres \
  sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql --tuples-only --no-align --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" -c "SELECT COALESCE(max(version), '\''unknown'\'') FROM nexus_schema_migrations"' \
  | tr -d '\r\n')
CHECKSUM=$(sha256sum "$TEMP_BACKUP" | awk '{print $1}')
mv "$TEMP_BACKUP" "$BACKUP_PATH"

cat > "$METADATA_PATH.tmp" <<EOF
{
  "backup_file": "$BACKUP_NAME",
  "created_at": "$STAMP",
  "migration_version": "$MIGRATION_VERSION",
  "sha256": "$CHECKSUM"
}
EOF
mv "$METADATA_PATH.tmp" "$METADATA_PATH"
chmod 600 "$BACKUP_PATH" "$METADATA_PATH"
trap - EXIT

printf 'Backup created: %s\n' "$BACKUP_PATH"
