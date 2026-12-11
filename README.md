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

One instance (the hub, the one you open in the browser) can pass requests through to other instances (machines), so one board shows agents on several computers. Every instance runs the same code. Any instance can be a hub, a machine, or both, with two instances each listing the other. The steps below are the same whichever computer takes which role; only the direction of the ssh tunnel depends on which computer can ssh to which.

1. On the machine, make its token. This prints the token file's path (`~/.config/modelboard/machine-token`, mode 0600); running it again replaces the token.

   ```sh
   pnpm --filter @modelboard/server run token
   ```

   A machine with a token file and no password answers token requests only.

2. On the hub, make a folder for the tunnel sockets that only you can open, for example `mkdir -m 700 ~/.local/state/modelboard-tunnels`. Keep socket paths short: macOS allows 104 bytes.

3. Open the tunnel. It makes a unix socket on the hub that leads to the machine's API port (8520 when installed, 8521 in development). Keep it running with a launchd agent or a systemd user unit.
   - When the machine can ssh to the hub, run this on the machine. sshd does not replace an existing socket, so remove a stale one first:

     ```sh
     ssh <hub> rm -f <socket>
     ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
       -R <socket>:127.0.0.1:8520 <hub>
     ```

   - When the hub can ssh to the machine, run this on the hub instead:

     ```sh
     ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
       -o StreamLocalBindUnlink=yes -L <socket>:127.0.0.1:8520 <machine>
     ```

   `<socket>` is the absolute path of the socket on the hub, inside the folder from step 2.

4. On the hub, list the machine in `~/.config/modelboard/machines.json` (mode 0600, as it holds tokens). The hub reads the file again when it changes.

   ```json
   [
     {
       "id": "mac",
       "name": "Mac",
       "socket": "~/.local/state/modelboard-tunnels/mac.sock",
       "token": "<contents of the machine's token file>"
     }
   ]
   ```

   | Field    | Meaning                                                                |
   | -------- | ---------------------------------------------------------------------- |
   | `id`     | Lowercase letters, digits and dashes; appears in the hub's URLs        |
   | `name`   | Shown in the UI                                                        |
   | `socket` | Unix socket that leads to the machine's API (`~` allowed)              |
   | `url`    | Instead of `socket`: the machine's API origin, e.g. `http://host:8520` |
   | `token`  | The machine's token                                                    |

The hub passes `/api/machines/<id>/<path>` to the machine's `/api/<path>` with the token, for browser sessions only. Requests that arrive with a token are not passed on again, so two instances that list each other cannot loop.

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

## Conversation history search

`history/` (Python, independent of the server) indexes the Claude Code transcripts under `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`) into SQLite with keyword and, once embedded, semantic search. `bin/modelboard-history` runs it:

```
modelboard-history search QUERY [--project S] [--since D] [--until D] [--main-only]
modelboard-history search --show REF [--context N]
modelboard-history update | stats | embed | bench N | slim
```

`update`, `stats`, `search` and `slim` need python3; `embed` and hybrid search need [uv](https://docs.astral.sh/uv/) (the first `embed` pass over a large history takes many CPU hours). The index lives in `$XDG_DATA_HOME/modelboard/history` (`MODELBOARD_HISTORY_DIR` overrides it). Globs of project folders to leave out go in `$XDG_CONFIG_HOME/modelboard/history-exclude`, one per line. `MODELBOARD_HISTORY_ROOTS` (colon-separated folders) are stripped from project names in results.

To keep the index current on Linux, copy `deploy/modelboard-history-{update,embed,slim}.{service,timer}` to `~/.config/systemd/user/` and enable the timers. The units run `~/.local/share/modelboard/current/bin/modelboard-history`, so they follow each deploy. `pnpm test:history` runs the indexer's test.

## Layout

- `packages/shared`: schemas and the API, event and internal contracts
- `packages/core`: domain, use cases, SQLite repositories
- `apps/server`: API, realtime events, auth, serves the web app
- `apps/agent-host`: runs each agent through the Claude Agent SDK
- `apps/web`: Svelte 5 client ([structure](apps/web/src/README.md))
