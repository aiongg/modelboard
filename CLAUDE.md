# Modelboard

Brainstorming board: infinite canvas (pan/zoom, dot grid), tool rail, sticky notes.
Plan and contract: `.thoughts/plan.md`. Web layer rules: `apps/web/src/README.md`.

## Layout

Design for the current milestone: `.thoughts/design-agents.md`.

- `packages/shared`: domain schemas (zod), the HTTP, SSE and internal-link contract, pure helpers. Change it first when an API changes.
- `packages/core`: clean architecture (`domain` ← `application`; `infrastructure` implements domain ports). Used by both server processes; consumers import only from its `index.ts`. Only `infrastructure/db/database.ts` knows the SQL engine.
- `apps/server`: Express 5 API, SSE realtime hub, password auth, and the client for the agent host. `main.ts` is the composition root.
- `apps/agent-host`: runs agents through the Claude Agent SDK, reached by the API over a unix socket. Separate process so API restarts never kill agents.
- `apps/web`: Svelte 5 runes, atomic design (`atoms` → `molecules` → `organisms` → `templates` → `pages`). Only pages read stores.

## Rules

- Storage may become a remote database: repository methods stay async, avoid N+1, the client never waits on the server to show a change.
- Ids are client-generated UUIDs; every endpoint is safe to retry.
- Schema changes are new files in `packages/core/src/infrastructure/db/migrations/`, registered in its `index.ts`. Never edit a shipped migration.
- Each table has one writing process (design §2). The agent host writes agent runtime state and transcript entries; the API writes everything else.
- No test calls a real model.
- The password is set by the owner with `pnpm --filter @modelboard/server password`. Never run it from a Claude session.

## Commands

- `pnpm dev`: web on 127.0.0.1:8520 (proxies `/api`), api on 127.0.0.1:8521.
  Runs as the `modelboard-dev` user service; URL https://modelboard.example.com.
- `pnpm check`: typecheck, lint, prettier, tests. Run through `build-slot`.
- `pnpm build && pnpm start`: production mode, the server serves the built web app (`STATIC_DIR`).
