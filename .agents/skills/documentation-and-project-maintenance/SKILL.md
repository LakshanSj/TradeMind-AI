---
name: documentation-and-project-maintenance
description: Maintain TradeMind AI architecture docs, API docs, database schema docs, model cards, setup/deployment guides, changelogs, and technical decision records (ADRs). Activate when architecture, APIs, database schemas, environment variables, or workflows change.
---

# Documentation and Project Maintenance

## 1. Purpose and Scope

This skill keeps **TradeMind AI** understandable, reproducible, and honest to its actual implementation state.

It covers:
- `README.md`, setup guides (Ubuntu & Windows), and `.env.example`.
- Architecture & data-flow documentation.
- API, database schema, and ML model documentation (targets, horizons, features, known limitations).
- Technical Decision Records (ADRs) and changelogs.

## 2. Relevant Project Architecture

- **Current `HEAD` state**:
  - `README.md` — Describes the legacy "AI Stock & Crypto Prediction System" (`yfinance`, LightGBM, Recharts, `start-local.ps1`) and currently exposes default admin credentials (`adminTrading` / `Admin@Trading2025!`).
  - `frontend/README.md` — Default Vite React template README.
  - `SECURITY.md` — Security policy.
  - **Not yet in `HEAD`**: `docs/` directory, ADRs, `CHANGELOG.md`, `.env.example`, or DB/model cards.

## 3. Important File and Directory References

- `README.md` — Primary project overview and local setup guide.
- `SECURITY.md` — Security reporting policy.
- `frontend/README.md` — Frontend-specific setup/build notes.
- Target docs:
  - `docs/architecture.md` — Component boundaries and data flow.
  - `docs/adr/` — Architecture Decision Records (e.g., Binance vs yfinance, TimescaleDB, LightGBM vs DL).
  - `docs/models.md` — Model horizons, features, calibration, and limitations.
  - `CHANGELOG.md` — User-visible and breaking changes.

## 4. Development Rules

1. **Document reality, not aspirations**: Clearly distinguish **implemented** features from **planned/in-progress** work. Never document unimplemented endpoints or services as working.
2. **Never publish real or default production secrets**: Remove hardcoded credentials from docs as soon as env-based auth is wired; point to `.env.example` instead.
3. **Update docs with code changes**: Any PR/change that alters API routes, env vars, DB tables, model artifacts, or startup commands must update the corresponding documentation in the same task.
4. **Verify every command in docs**: Only include CLI commands, file paths, and URLs verified against the repository.
5. **Include research disclaimers**: State clearly that TradeMind AI is a personal research/decision-support tool and backtest/paper-trading metrics do not guarantee future performance.

## 5. Implementation Workflow

**Before implementation**
1. Read `README.md` and any related docs in `docs/` to see what is currently documented.
2. Identify which docs become stale due to the planned code or config change.

**During implementation**
1. Update setup instructions, `.env.example`, API endpoint tables, or model docs alongside the code change.
2. For major architectural shifts (e.g., migrating `yfinance` -> Binance or CSV -> TimescaleDB), add a short ADR in `docs/adr/NNNN-title.md` (Context, Decision, Consequences).

**After implementation**
1. Check all markdown file links and command snippets against actual repo paths.
2. Verify no stale references to deleted files or removed endpoints remain.

## 6. Code Quality Requirements

- Keep docs concise, scannable (tables, lists, exact commands), and free of fluff.
- Use consistent terminology across docs, code, and UI (`symbol`, `interval`, `horizon`, `BUY`/`SELL`/`HOLD`).

## 7. Common Mistakes to Avoid

- Leaving `README.md` describing `yfinance`/CSV when the code has moved to Binance/TimescaleDB (or vice versa).
- Documenting planned `docker-compose.yml` commands before `docker-compose.yml` actually exists.
- Copying outdated model feature counts or endpoint paths without checking the code.

## 8. Testing and Validation Procedures

- Verify all referenced file paths exist in the repository.
- Verify setup/dev commands (`uvicorn ...`, `npm run build`, `pytest`) match `requirements.txt` and `frontend/package.json`.

## 9. Integration Requirements

- **With all skills**: Every domain skill (`trademind-architecture`, `database-engineering`, `ml-model-development`, `fastapi-backend`, `devops-and-local-deployment`) relies on this skill whenever interfaces, schemas, or workflows change.

## 10. Completion Checklist

- [ ] Documentation reflects the actual current implementation (no phantom features).
- [ ] All new env vars, endpoints, migrations, and commands documented.
- [ ] No hardcoded secrets or credentials in docs.
- [ ] Referenced paths and commands verified against the repository.
