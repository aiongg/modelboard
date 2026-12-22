# Modelboard

A board for working with several Claude agents at once. Work is organised as tasks: each task has its chat with the agent working on it and a context rail of notes, cards and sub-tasks, and quick questions stay plain chats. Projects are folders. It works on phones, and agents keep running through server restarts and deploys.

It is a single-user app that runs agents on your own machine, with your own Claude login and file access. Keep it on a private network.

## Working with agents

- Ask for sub-tasks in plain words: "split this into sub-tasks", or "do the API first, then the button". The agent writes their briefs, starts them and checks the results.
- When an agent needs a decision or approval, answer in the chat that asked. If it asked for another task, it passes your message on in your own words, and the other agent sees that they are yours.
- What waits on you is at the top of each task's panel, under Needs you.

## Requirements

- Linux with systemd user services, or macOS (headless, see below)
- Node 24+ and pnpm
- The `claude` CLI, signed in
- `trash` (trash-cli; built into macOS 14 and later): the deploy script moves old releases there, and deletes them without it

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

To add a computer, make a pairing code on the hub (`POST /api/pairing-codes` from a logged-in browser; it is valid for ten minutes and pairs one machine), then run this on the new computer:

```sh
curl -fsSL https://<hub address>/api/link/install.sh | sh -s -- <code>
```

It needs Node 24+ and the `claude` CLI, and says what is missing. It finds them, and pnpm, through your interactive shell, so a `claude` shell function or a node that only `.zshrc` sets up works too. It downloads the source of the release the hub runs (the code opens the download without using it up), builds it into `~/.local/share/modelboard` as `scripts/deploy-local.sh` does, sets up the services (launchd on macOS, systemd user units on Linux) and pairs. The services get absolute paths to node and claude and the `PATH` of your interactive shell, recorded in `~/.local/share/modelboard/install.env`, so they do not depend on your shell's startup files. The machine's name is its host name; set `MODELBOARD_NAME` to choose another. Running the command again is safe, also over an install made with `deploy-local.sh`; it pairs again with the new code and the hub forgets the earlier pairing. On Linux, run `loginctl enable-linger` once if the services should run while you are logged out.

An installed machine keeps to the hub's release: when they differ as its link comes up, it fetches the hub's source with its credential and runs `deploy-local.sh --update`, which switches to the new release and restarts the services only after the build succeeded. Running agents keep going, as with any deploy. A failed update leaves the old release running; the machine tries that release again after 10 minutes, then four times longer each time, up to a day (`update.json`; the log is `logs/update.log`). A hub that runs from a checkout (release `dev`) has nothing to install, and a machine running from a checkout never updates.

An instance that is already installed pairs with a code like this; the running server picks it up within a few seconds:

```sh
pnpm --filter @modelboard/server run hub connect https://<hub address> <code> [name]
```

`hub status` shows the hub it is paired with; `hub disconnect` unpairs it. A machine that has a password can do the same from its API (`GET|PUT|DELETE /api/hub`).

To remove an install made by `install.sh` or `deploy-local.sh`, run `~/.local/share/modelboard/current/scripts/uninstall.sh` (`--yes` skips the question, `--force` allows an install without `install.env`, `MODELBOARD_HOME` names another install folder). It disconnects from the hub, stops and removes the services and this install's agent workers, and removes the install folder and `hub-link.json`. It keeps the database (`data/`) and the other files in `~/.config/modelboard`; `--purge` removes the database too. The hub still lists the machine until you remove it there.

The hub address must be https, except for `http://localhost` or `http://127.0.0.1`. The hub keeps a hash of each machine's credential in `~/.config/modelboard/paired-machines.json`; the machine keeps the hub address and its credential in `~/.config/modelboard/hub-link.json`. Both files are mode 0600.

The hub lists its machines at `GET /api/machines` and passes `/api/machines/<id>/<path>` to the machine's `/api/<path>` over the link, for browser sessions only. Requests that arrive over a link get into the machine's API without a session, but never reach its own machines, hub link or pairing routes, so they cannot be passed on further. `DELETE /api/machines/<id>` on the hub revokes the machine's credential and drops its link; the machine then forgets the hub and stops reconnecting. When a reverse proxy sits in front of the hub, it must pass WebSocket upgrades on `/api/link`.

Agents can list, read and message agents on other instances. The hub's agents reach its machines over the link (`/api/peer/...` on the machine, which only the hub's server reaches). A machine's agents reach the hub over HTTPS with the machine's credential (`/api/link/peer/...`), only while the hub allows it for that machine in Settings → Machines; it is off when a machine pairs. A machine's agents reach only the machine and its hub, not the hub's other machines. Each message carries its sender (machine and agent); the receiver checks the sender's machine against the link it came over and takes at most 10 messages a minute from one agent, 30 a minute and 20 sending agents per 10 minutes from one machine, and 50 waiting for one agent (delivered, and no turn of it has started since). Lists and reads are limited to 60 a minute per machine, cover only agents with a window, and are logged without their content. A chain of messages between agents ends after 6: a message sent from a turn another agent's message started counts one more than that message, and the tool refuses past 6. A message to an agent whose worker still runs a release from before agent messages is refused until that worker has exited. On each instance, the agent host reaches all this through the server's peer API: a unix socket beside the agent host's (`agent-host.peer.sock`), with a secret the server writes at each start (`agent-host.peer-secret`, mode 0600). Agents use it through the `machines_list`, `agents_list`, `agent_read` and `agent_send` tools. The model reads a message sent with `agent_send`, from here or from another machine, between start and end markers that carry the message id; the start marker names the sender, its machine and how to reply, and says it is a request from an agent, not from the user. The marker brackets and keyword are taken out of the sender's title, machine name and text, so a message cannot end its quote early. `agent_read` quotes the last reply the same way. The chat shows the message as from that agent on that machine.

## Settings

| Variable             | Default | Meaning                                             |
| -------------------- | ------- | --------------------------------------------------- |
| `MAX_RUNNING_AGENTS` | 20      | Turns running at once on this computer (see below)  |
| `MIN_FREE_MEMORY`    | `4G`    | Turns stay queued while available memory is lower   |
| `WORKER_MEMORY_MAX`  | `4G`    | Memory limit of each agent's unit                   |
| `WORKER_MODE`        |         | `systemd`, or `detached` (the default on macOS)     |
| `WORKER_SHELL`       | zsh     | Login shell that starts each agent                  |
| `AGENT_IDLE_TIMEOUT` | 15 min  | How long an idle agent process stays up             |
| `CLAUDE_BIN`         |         | Path to `claude`, if it is not on `PATH`            |
| `GH_BIN`             |         | Path to `gh` for GitHub items, if not on `PATH`     |
| `CLAUDE_ACCOUNT_CMD` |         | Optional command that lists several Claude accounts |
| `DEV_ALLOWED_HOSTS`  |         | Extra hosts the dev server accepts                  |
| `BUILD_WRAPPER`      |         | Command the deploy script runs the build under      |

A limit set in the app under Settings → Machines ("Simultaneous agents") takes precedence over `MAX_RUNNING_AGENTS` and applies without a restart. Each linked machine has its own limit there, 20 unless set; the hub's `MAX_RUNNING_AGENTS` does not apply to it.

The first nine belong to the agent host's environment; the server reads `GH_BIN` too. Server settings are in `apps/server/.env.example`.

### Database

The server, the agent host and the agents' workers share one database: by default the SQLite file `DATABASE_PATH` (`data/modelboard.sqlite`). To use PostgreSQL instead, for example a managed server, give the server and the agent host the same settings:

| Variable             | Default | Meaning                                                                 |
| -------------------- | ------- | ----------------------------------------------------------------------- |
| `DATABASE_URL`       |         | `postgres://user:password@host:5432/name`; when set, it replaces SQLite |
| `DATABASE_POOL_SIZE` | 10      | Connections of the server's and the host's pools; each worker keeps 2   |

TLS and other connection settings go in the URL's query, as node-postgres reads them: `?sslmode=require`, or `?sslmode=verify-full&sslrootcert=/path/to/ca.pem`. The URL holds the password, so keep it in a file only you can read, for example a systemd drop-in (`systemctl --user edit modelboard.service`, and the same for `modelboard-agent-host.service`) with `EnvironmentFile=` naming a mode-0600 file. The agent host hands it to each worker unit by name, so it never appears on a command line, and agents' sessions do not get it. The worker logs still go beside `DATABASE_PATH`.

Both services migrate the database when they start. PostgreSQL has its own migrations (`packages/core/src/infrastructure/db/migrations-postgres`), which end in the same tables and columns as SQLite's; data is not copied from one to the other. Both engines store the same values: flags are 0/1 integers, timestamps ISO 8601 text, JSON text; text compares and sorts byte by byte (collation `C` on PostgreSQL); 64-bit integers come back as numbers.

On PostgreSQL, transactions run at `SERIALIZABLE` isolation. A transaction that conflicts with a concurrent one (SQLSTATE `40001` or `40P01`) runs again, up to 10 attempts with a short random wait before each, so concurrent writes to the same rows neither lose an update nor fail the request. SQLite runs one write transaction at a time.

Tests also run on PostgreSQL when `TEST_DATABASE_URL` names a server they may create schemas on.

## Conversation history search

The indexer in `packages/core/src/infrastructure/history` (TypeScript; `bin/modelboard-history` runs it, independent of the server process) indexes the Claude Code transcripts under `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`) into SQLite with keyword and, once embedded, semantic search. The vectors come from `history/embed.py`, a Python helper that reads and writes the same file:

```
modelboard-history search QUERY [--project S] [--since D] [--until D] [--main-only]
modelboard-history search --show REF [--context N]
modelboard-history update | stats | embed | bench N | slim
```

`update`, `stats` and `search` need only Node 24; `slim` needs python3 and zstd; `embed` and hybrid search run `history/embed.py` in a Python venv in `$XDG_DATA_HOME/modelboard/history-venv` (`MODELBOARD_HISTORY_VENV` overrides it). [uv](https://docs.astral.sh/uv/) builds it from the script's inline dependencies on first use and whenever they change; running needs no uv process (the first `embed` pass over a large history takes many CPU hours). The index lives in `$XDG_DATA_HOME/modelboard/history` (`MODELBOARD_HISTORY_DIR` overrides it). Globs of project folders to leave out go in `$XDG_CONFIG_HOME/modelboard/history-exclude`, one per line. `MODELBOARD_HISTORY_ROOTS` (colon-separated folders) are stripped from project names in results.

To keep the index current on Linux, copy `deploy/modelboard-history-{update,embed,slim}.{service,timer}` to `~/.config/systemd/user/` and enable the timers. The units run `~/.local/share/modelboard/current/bin/modelboard-history`, so they follow each deploy. The indexer's tests run with `pnpm test`; `pnpm test:history` runs the Python helper's test.

The web app's History screen searches and reads this index, and its Usage screen shows token use and what the same tokens would cost at API list prices, by day, model, account, project and conversation.

## Layout

- `packages/shared`: schemas and the API, event and internal contracts
- `packages/core`: domain, use cases, repositories on SQLite or PostgreSQL
- `apps/server`: API, realtime events, auth, serves the web app
- `apps/agent-host`: runs each agent through the Claude Agent SDK
- `apps/web`: Svelte 5 client ([structure](apps/web/src/README.md))
