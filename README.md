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

## Machines

One instance (the hub, the one you open in the browser) shows agents on other computers (machines), each running its own complete Modelboard. Every instance runs the same code, and any instance can be a hub, a machine, or both.

A machine dials out to the hub's ordinary web address over a WebSocket and keeps that link open; it opens no port and needs no password of its own. A paired hub can do on the machine whatever the board can do, including running commands as the user Modelboard runs as there. Pair only computers you trust the hub with.

1. On the hub, make a pairing code (`POST /api/pairing-codes` from a logged-in browser). It is valid for ten minutes and pairs one machine.
2. On the machine, pair with it:

   ```sh
   pnpm --filter @modelboard/server run hub connect https://<hub address> <code> [name]
   ```

   The running server picks up the pairing within a few seconds and connects. `hub status` shows the hub it is paired with; `hub disconnect` unpairs it. A machine that has a password can do the same from its API (`GET|PUT|DELETE /api/hub`).

The hub address must be https, except for `http://localhost` or `http://127.0.0.1`. The hub keeps a hash of each machine's credential in `~/.config/modelboard/paired-machines.json`; the machine keeps the hub address and its credential in `~/.config/modelboard/hub-link.json`. Both files are mode 0600.

The hub lists its machines at `GET /api/machines` and passes `/api/machines/<id>/<path>` to the machine's `/api/<path>` over the link, for browser sessions only. Requests that arrive over a link get into the machine's API without a session, but never reach its own machines, hub link or pairing routes, so they cannot be passed on further. `DELETE /api/machines/<id>` on the hub revokes the machine's credential and drops its link; the machine then forgets the hub and stops reconnecting. When a reverse proxy sits in front of the hub, it must pass WebSocket upgrades on `/api/link`.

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
