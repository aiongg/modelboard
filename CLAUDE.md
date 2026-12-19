# Modelboard

A board of tasks and chats for working with several Claude agents. Each task has a view with a chat and a context rail, and the app is used mostly from a phone browser. pnpm workspace, strict TypeScript.

## Where things are

| To change                                       | Look in                                                        |
| ----------------------------------------------- | -------------------------------------------------------------- |
| An API, event or domain type (change first)     | `packages/shared/src`                                          |
| Business rules, database                        | `packages/core/src` (`application`, `infrastructure/db`)       |
| HTTP routes, SSE, auth, static files            | `apps/server/src/http`                                         |
| Running agents: SDK, permissions, transcripts   | `apps/agent-host/src` (`runtime`, `sessions`)                  |
| Agent processes: start, adopt, queue            | `apps/agent-host/src/supervisor`, `worker`                     |
| Tools agents get on the board                   | `apps/agent-host/src/tools`                                    |
| UI (read `apps/web/src/README.md` first)        | `apps/web/src`: `components`, `pages`                          |
| Client state, offline saving, reconnect, reload | `apps/web/src/lib`: `state`, `sync`, `realtime`, `storage`     |
| Keyboard, gestures, shell layout                | `apps/web/src/lib/actions`, `lib/core`, `components/templates` |

Browser → API (`apps/server`) → unix socket → agent host → one worker process per active agent. The API and the host share one SQLite database through `packages/core`.

`.thoughts/` (untracked, main checkout only): `local.md` has this machine's deploy command and URL. `design-agents.md` is the design, by section; read only the section you need, and trust the code over it.

## Rules

- `core` is consumed only through its `index.ts`; only `infrastructure/db/database.ts` knows the SQL engine. In the web app only pages read stores.
- Storage may become remote: repository methods stay async, no N+1, the client never waits on the server to show a change.
- Ids are client-generated UUIDs; every endpoint is safe to retry.
- Never lose what the user typed: unsent input and writes survive a reload.
- Schema changes are new files in `packages/core/src/infrastructure/db/migrations/`, registered in its `index.ts`. Never edit a shipped migration.
- Who writes what: only the host and workers write agent runtime state and transcript entries. Projects, boards, board items and new agents are written by the API for the user and by the host for agents' tools (`open_agents`, `board_*`), always through `core` use cases, each publishing its event. Only the API writes agent and app settings, with two exceptions: the host titles an agent that still has the default title, and its task while that has the default title; the host sets the model and effort of a task's session for `task_update`; while `autoAccount` is on, the host writes `defaultAccount` and each paired machine's `machineAccounts`, and moves a chat off a full account (the hub's host does this for machines' chats too); and once `STORE_ACCOUNT_EMAILS` is on, each host at startup rewrites stored account names to login emails on its own computer's agents and settings (`storeAccountEmails`).
- Workers on earlier releases keep running across deploys and send events in their release's shapes. A field added to a shared schema that workers send needs a default. They also read rows written by later releases, so they must tolerate item kinds they don't know: listings skip rows that don't parse (`KyselyBoardItemRepository`).
- No test calls a real model.
- The owner sets the password (`pnpm --filter @modelboard/server password`). Never run it.
- The repo is public: no names, emails, domains, hostnames or home paths in files or commit messages.

## Working on a task

`main` is what gets deployed, and several agents work here at once. So:

- Never commit on `main` except to merge a branch. Do each task on its own branch in its own worktree: `git worktree add ~/.cache/modelboard-wt/<branch> -b <branch> main`, then `pnpm install` there (or the worktree your harness made for you). The pre-commit hook in `scripts/git-hooks` rejects other commits on `main`; enable it once per clone with `git config core.hooksPath scripts/git-hooks`.
- Land only finished work. A task with several steps stays on its branch until all of it works, then lands as one merge. Unfinished work stays on the branch, committed.
- To land: merge `main` into your branch, run `pnpm check` there (typecheck, lint, prettier, tests; under a minute) and fix what fails, then in the main checkout run `git merge --no-ff <branch>`. If `main` moved in between, repeat.
- A migration takes the next free number when it lands. Renumber yours if `main` took that number; a migration that never landed may be renumbered.
- Leave uncommitted changes that aren't yours, in any checkout.
- After landing, deploy from `main` with `scripts/deploy-local.sh`. Running agents, you included, survive the deploy. Push only when asked.
- Never point development at the live instance (ports 8520/8521, the default socket and database). Throwaway servers need `AUTH_MODE=disabled`, a scratch `DATABASE_PATH`, `AGENT_HOST_SOCKET` and `AGENT_SOCKETS_DIR`, `PORT=853x`, and Vite with `API_TARGET`.
- Agent workers are user units `modelboard-agent-<agentId>.service` (`journalctl --user -u <unit>` for logs). `systemctl --user stop 'modelboard-agent-????????-*'` stops them all, yourself included.
