---
name: devops-and-local-deployment
description: Manage Dockerfiles, Docker Compose, Ubuntu Linux local deployment, environment variables, container health checks, persistent volumes, service dependencies, resource limits, and database backup/recovery. Activate when creating or editing Dockerfiles, docker-compose.yml, .env.example, or startup/backup scripts.
---

# DevOps and Local Deployment

## 1. Purpose and Scope

This skill governs local infrastructure, containerization, and Ubuntu Linux operations for **TradeMind AI** on personal hardware (AMD Ryzen 5 7000-series, 16 GB RAM, RTX 3050 4 GB VRAM).

It ensures:
- Services (FastAPI, ingestion worker, PostgreSQL 16 + TimescaleDB, Redis 7, React/Nginx or Vite dev) run reliably via Docker Compose on Ubuntu without paid cloud dependencies.
- Databases and internal caches are **never exposed to public network interfaces** by default.
- Persistent data volumes are protected, backed up, and bounded in memory/disk usage.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - Only `start-local.ps1` (Windows PowerShell launcher creating `.venv`, running `uvicorn src.api.main:app --port 8000 --reload`, and `npm run dev` in `frontend/`) and `requirements.txt` exist.
  - **Not yet in `HEAD`**: `Dockerfile`, `docker-compose.yml`, `.env.example`, Ubuntu systemd/shell scripts, or backup scripts.
  - **Note on `requirements.txt`**: Currently pins `--extra-index-url https://download.pytorch.org/whl/cpu` (CPU PyTorch), which keeps container images small and avoids unnecessary VRAM usage.

## 3. Important File and Directory References

- `start-local.ps1` — Existing Windows local dev launcher.
- `requirements.txt` — Python dependencies.
- `.gitignore` — Must ignore `.env`, `.venv/`, `data/`, `models/`, `logs/`, `node_modules/`.
- Target files:
  - `docker-compose.yml` — Local multi-service stack.
  - `Dockerfile` / `frontend/Dockerfile` — Reproducible builds.
  - `.env.example` — Documented environment variables (never `.env` committed).
  - `scripts/backup_db.sh` — `pg_dump` backup script for Ubuntu.

## 4. Development Rules

1. **Bind internal services to `127.0.0.1` only**: In `docker-compose.yml`, always bind PostgreSQL (`127.0.0.1:5432:5432`), Redis (`127.0.0.1:6379:6379`), and dev/admin services to loopback—never `0.0.0.0`.
2. **Never commit `.env` or secrets**: Commit `.env.example` with placeholder values only. Verify `.gitignore` excludes `.env` and `frontend/.env`.
3. **Never silently destroy persistent volumes**: Never run `docker compose down -v` or `docker volume rm` without explicit user confirmation and a backup.
4. **Resource limits for 16 GB RAM**: Set `mem_limit` / `deploy.resources.limits.memory` on containers (e.g., Postgres `2g`, Redis `512m`, Backend `4g`, Worker `2g`) and configure Postgres `shared_buffers` conservatively (e.g., `512MB`).
5. **Health checks & startup ordering**: Every service must define a `healthcheck` (`pg_isready`, `redis-cli ping`, HTTP `/health`), and dependent services must use `depends_on: { condition: service_healthy }`.
6. **Log rotation**: Configure Docker `json-file` logging with `max-size: "10m"` and `max-file: "5"` so local disk does not fill up.

## 5. Implementation Workflow

**Before implementation**
1. Inspect `requirements.txt`, `start-local.ps1`, and `frontend/package.json`.
2. Verify whether the target environment is Ubuntu Docker Compose or local `.venv` dev.

**During implementation**
1. Write multi-stage Dockerfiles (non-root user, slim Python 3.12 base, `.dockerignore` excluding `.git`, `node_modules`, `.venv`, `data`, `models`).
2. Configure `docker-compose.yml` with named volumes (`timescaledb_data`, `redis_data`, `mlruns_data`), `127.0.0.1` port bindings, health checks, and log rotation:

```yaml
services:
  timescaledb:
    image: timescale/timescaledb:latest-pg16
    ports:
      - "127.0.0.1:5432:5432"
    environment:
      POSTGRES_USER: ${POSTGRES_USER:-trademind}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB:-trademind}
    volumes:
      - timescaledb_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-trademind}"]
      interval: 10s
      timeout: 5s
      retries: 5
    mem_limit: 2g
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "5"
```

3. Provide a `pg_dump` backup/restore script for Ubuntu cron or manual runs before migrations.

**After implementation**
1. Validate compose syntax (`docker compose config --quiet`).
2. Test container build and health check status (`docker compose ps`).

## 6. Code Quality Requirements

- Pin major/minor Docker image tags (`python:3.12-slim`, `timescale/timescaledb:latest-pg16`, `redis:7-alpine`), never unpinned `:latest` for application runtimes.
- Use `exec` form (`CMD ["uvicorn", ...]`) in Dockerfiles so `SIGTERM` reaches the process cleanly for graceful shutdown.

## 7. Common Mistakes to Avoid

- Publishing `5432:5432` or `6379:6379` on `0.0.0.0` (exposes DB/Redis to LAN/public).
- Running `docker compose down -v` during routine restarts (wipes TimescaleDB history).
- Omitting `.dockerignore` (copies `node_modules`, `.venv`, or large PDFs into Docker build context).
- Hardcoding passwords in `docker-compose.yml` instead of `${VAR:?error}`.

## 8. Testing and Validation Procedures

- Validate compose file:
  ```bash
  docker compose config --quiet
  ```
- Verify no secrets in tracked files and `.env` is ignored:
  ```bash
  git check-ignore -v .env
  ```
- Verify health checks pass when stack is up:
  ```bash
  docker compose ps
  ```

## 9. Integration Requirements

- **With `database-engineering`**: Ensure TimescaleDB image includes `timescaledb` extension and persistent volume is backed up before migrations.
- **With `fastapi-backend`**: Pass `DATABASE_URL`, `REDIS_URL`, `CORS_ORIGINS`, and `ADMIN_PASSWORD_HASH` via environment variables.

## 10. Completion Checklist

- [ ] Postgres, Redis, and dev ports bound to `127.0.0.1` only.
- [ ] `.env.example` updated; no secrets committed.
- [ ] Health checks, memory limits, and log rotation configured.
- [ ] `docker compose config --quiet` passes without warnings.
- [ ] Backup/restore procedure documented and tested.
