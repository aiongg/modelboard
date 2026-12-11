# Modelboard

An infinite canvas for working with several Claude agents at once. Each agent has its own window next to sticky notes, grouped into one workspace per project folder. It works on phones, and agents keep running through server restarts and deploys.

It is a single-user app that runs agents on your own machine, with your own Claude login and file access. Keep it on a private network.

## Requirements

- Linux with systemd user services, or macOS (headless, see below)
- Node 24+ and pnpm
- The `claude` CLI, signed in
- `trash` (trash-cli; built into macOS 14 and later), used by the deploy script

## Develop

```sh
pnpm install
AUTH_MODE=disabled pnpm dev                    # web on 127.0.0.1:8520, API on :8521
pnpm --filter @modelboard/agent-host dev       # in a second terminal
pnpm check                                     # typecheck, lint, prettier, tests
```

If you also run a deployed instance on the same machine, give development its own ports, database and socket (see `CLAUDE.md`).

## Run

1. Set a password: `pnpm --filter @modelboard/server password`
2. Copy `deploy/modelboard.service` and `deploy/modelboard-agent-host.service` to `~/.config/systemd/user/`. The host unit starts through `zsh -lc`; adjust it for another shell.
3. Run `scripts/deploy-local.sh`. It builds the committed version into `~/.local/share/modelboard/releases/` and restarts both services.
4. Open http://127.0.0.1:8520, or put an HTTPS reverse proxy in front.

### macOS

Run `scripts/deploy-local.sh` from a terminal in the logged-in session. It builds the release and installs the launchd agents `modelboard.api` and `modelboard.agent-host`; logs are in `~/.local/share/modelboard/logs/`, each agent's in `data/worker-logs/`. The services start through `zsh -lc`, so `node`, `claude` and `gh` must be on the `PATH` that `.zprofile` or `.zshenv` sets. Agents have no memory limit and turns do not wait for free memory.

## Settings

| Variable             | Default | Meaning                                             |
| -------------------- | ------- | --------------------------------------------------- |
| `MAX_RUNNING_AGENTS` | 20      | Turns running at once                               |
| `MIN_FREE_MEMORY`    | `4G`    | Turns stay queued while available memory is lower   |
| `WORKER_MEMORY_MAX`  | `4G`    | Memory limit of each agent's unit                   |
| `WORKER_MODE`        |         | `systemd`, or `detached` (the default on macOS)     |
| `WORKER_SHELL`       | zsh     | Login shell that starts each agent                  |
| `AGENT_IDLE_TIMEOUT` | 15 min  | How long an idle agent process stays up             |
| `CLAUDE_BIN`         |         | Path to `claude`, if it is not on `PATH`            |
| `GH_BIN`             |         | Path to `gh` for GitHub windows, if not on `PATH`   |
| `CLAUDE_ACCOUNT_CMD` |         | Optional command that lists several Claude accounts |
| `DEV_ALLOWED_HOSTS`  |         | Extra hosts the dev server accepts                  |
| `BUILD_WRAPPER`      |         | Command the deploy script runs the build under      |

The first nine belong to the agent host's environment; the server reads `GH_BIN` too. Server settings are in `apps/server/.env.example`.

## Layout

- `packages/shared`: schemas and the API, event and internal contracts
- `packages/core`: domain, use cases, SQLite repositories
- `apps/server`: API, realtime events, auth, serves the web app
- `apps/agent-host`: runs each agent through the Claude Agent SDK
- `apps/web`: Svelte 5 client ([structure](apps/web/src/README.md))
