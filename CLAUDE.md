# Modelboard

Brainstorming board: infinite canvas (pan/zoom, dot grid), tool rail, sticky notes.
Plan and contract: `.thoughts/plan.md`. Web layer rules: `apps/web/src/README.md`.

## Layout

- `packages/shared`: domain schemas (zod) and the HTTP contract. Change it first when the API changes.
- `apps/server`: Express 5 + Kysely, clean architecture (`domain` ← `application` ← `http`; `infrastructure` implements domain ports; `main.ts` wires it). Only `infrastructure/db/database.ts` knows the SQL engine.
- `apps/web`: Svelte 5 runes, atomic design (`atoms` → `molecules` → `organisms` → `templates` → `pages`). Only pages read stores.

## Rules

- Storage may become a remote database: repository methods stay async, avoid N+1, the client never waits on the server to show a change.
- Ids are client-generated UUIDs; every endpoint is safe to retry.
- Schema changes are new files in `apps/server/src/infrastructure/db/migrations/`, registered in its `index.ts`. Never edit a shipped migration.

## Commands

- `pnpm dev`: web on 127.0.0.1:8520 (proxies `/api`), api on 127.0.0.1:8521.
  Runs as the `modelboard-dev` user service; URL https://modelboard.example.com.
- `pnpm check`: typecheck, lint, prettier, tests. Run through `build-slot`.
- `pnpm build && pnpm start`: production mode, the server serves the built web app (`STATIC_DIR`).
