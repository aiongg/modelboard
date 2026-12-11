# Modelboard

Brainstorming board: infinite canvas (pan/zoom, dot grid), tool rail, sticky notes.
Plan and contract: `.thoughts/plan.md`. Web layer rules: `apps/web/src/README.md`.

## Layout

Design for the current milestone: `.thoughts/design-agents.md`.

- `packages/shared`: domain schemas (zod), the HTTP, SSE and internal-link contract, pure helpers. Change it first when an API changes.
- `packages/core`: clean architecture (`domain` ← `application`; `infrastructure` implements domain ports). Used by both server processes; consumers import only from its `index.ts`. Only `infrastructure/db/database.ts` knows the SQL engine.
- `apps/server`: Express 5 API, SSE realtime hub, password auth, and the client for the agent host. `main.ts` is the composition root.
- `apps/agent-host`: runs agents through the Claude Agent SDK, reached by the API over a unix socket. The host (`src/main.ts`, `src/supervisor/`) supervises and routes; each active agent runs in its own worker process (`src/worker/`, design §11), so restarting the API or the host never interrupts a turn.
- `apps/web`: Svelte 5 runes, atomic design (`atoms` → `molecules` → `organisms` → `templates` → `pages`). Only pages read stores.

## Rules

- Storage may become a remote database: repository methods stay async, avoid N+1, the client never waits on the server to show a change.
- Ids are client-generated UUIDs; every endpoint is safe to retry.
- Schema changes are new files in `packages/core/src/infrastructure/db/migrations/`, registered in its `index.ts`. Never edit a shipped migration.
- Each table has one writing process (design §2). The agent host and its workers write agent runtime state and transcript entries; the API writes everything else.
- No test calls a real model.
- The password is set by the owner with `pnpm --filter @modelboard/server password`. Never run it from a Claude session.

## Commands

- `scripts/deploy-local.sh [ref]`: builds a committed version into `~/.local/share/modelboard/releases/<sha>` and serves it as the owner's instance on 127.0.0.1:8520 (https://modelboard.example.com). Restarts `modelboard.service` (API + built web) and `modelboard-agent-host.service`; running agents keep going on the release they started with, and release folders they use are never pruned. Data: `~/.local/share/modelboard/data/`. Deploy after each finished, checked batch of work.
- Agent workers are user units `modelboard-agent-<agentId>.service`, started by the host with `systemd-run` and exiting after `AGENT_IDLE_TIMEOUT` idle. List: `systemctl --user list-units 'modelboard-agent-????????-*'`. Stop one: `systemctl --user stop modelboard-agent-<agentId>`. Stop all agents: `systemctl --user stop 'modelboard-agent-????????-*'` (`'modelboard-agent-*'` also stops the host). Logs: `journalctl --user -u modelboard-agent-<agentId>`.
- Host settings for workers (env of `modelboard-agent-host.service`): `MAX_RUNNING_AGENTS` (default 20 turns at once), `MIN_FREE_MEMORY` (default `4G`; turns stay `queued` while `MemAvailable` is lower, checked every 5 s, admitted in order), `WORKER_MEMORY_MAX` (default `4G`, each worker unit's `MemoryMax`), `WORKER_RELEASE_DIR` (release new workers run), `AGENT_SOCKETS_DIR` (default `agents/` beside the host socket), `WORKER_MODE=inprocess` (development: workers run inside the host and stop with it).
- Development never uses 8520/8521 or the real socket: run throwaway servers with `AUTH_MODE=disabled`, a scratch `DATABASE_PATH`, `AGENT_HOST_SOCKET` and `AGENT_SOCKETS_DIR`, `PORT=853x`, and Vite with `API_TARGET`.
- `pnpm check`: typecheck, lint, prettier, tests. Run through `build-slot`.
- Parallel agents work in separate git worktrees: a shared checkout shares the git index, so their commits pick up each other's staged changes.
