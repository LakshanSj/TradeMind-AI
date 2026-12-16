#!/usr/bin/env bash
# Apply all SQL migrations to the running postgres container. Migrations must be idempotent.
# Usage: ./scripts/apply_migrations.sh   (from repo root; .env must exist)
set -euo pipefail

set -a; source .env; set +a

for f in database/migrations/*.sql; do
  echo "Applying $f"
  docker compose exec -T postgres \
    psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-trademind}" -d "${POSTGRES_DB:-trademind}" < "$f"
done
echo "Migrations applied."
