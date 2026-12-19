#!/usr/bin/env bash
# Build a version of Modelboard into its own release folder and serve it on a local port.
#
#   scripts/deploy-local.sh [<git-ref>]         a commit of this checkout; the working tree
#                                               stays free for development
#   scripts/deploy-local.sh --archive <file>    a source archive from a hub (scripts/install.sh)
#   scripts/deploy-local.sh --update <release>  fetch the hub's release and deploy it; a paired
#                                               machine's server runs this
#
# Each release keeps the source it was built from as source.tar.gz (one top folder, named
# after the release), which its server hands to machines as they install and update. An
# archive is built by its own copy of this script.
#
# Restarts the API and the agent host. Running agents keep going: each one runs on the
# release it started with, in its own unit (modelboard-agent-<agentId>) on Linux and its own
# process group on macOS, and the new host adopts it. Release folders that a running agent
# uses are never pruned. A failed build, or a release whose migrations fail on a copy of the
# database, leaves the running release as it was, and a release whose API does not answer its
# health check within MODELBOARD_HEALTH_TIMEOUT seconds (120) hands back to the one it replaced;
# all three exit with an error.
#
# Services: an install made by scripts/install.sh has install.env in MODELBOARD_HOME, and this
# script writes the service definitions from it. Without it, on macOS it installs the launchd
# agents from deploy/*.plist, which expect the default MODELBOARD_HOME; on Linux it restarts
# the units from deploy/*.service, which you install yourself.
set -euo pipefail
# The build needs the dev dependencies.
unset NODE_ENV

OS="$(uname -s)"
MODE=git
REF=HEAD
ARCHIVE=
TARGET=
while (($#)); do
  case "$1" in
    --archive) MODE=archive; ARCHIVE="${2:?--archive needs a file}"; shift ;;
    --update) MODE=update; TARGET="${2:?--update needs a release id}"; shift ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) REF="$1" ;;
  esac
  shift
done

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/$(basename "${BASH_SOURCE[0]}")"
ROOT="${MODELBOARD_HOME:-$HOME/.local/share/modelboard}"
INSTALL_ENV="$ROOT/install.env"
INSTALLED=
if [[ -f "$INSTALL_ENV" ]]; then
  INSTALLED=1
  # shellcheck source=/dev/null
  source "$INSTALL_ENV"
  export PATH="$SERVICE_PATH:$PATH"
  [[ -z "${XDG_CONFIG_HOME:-}" ]] || export XDG_CONFIG_HOME
fi
NAME="${SERVICE_NAME:-modelboard}"
PNPM="${PNPM_BIN:-pnpm}"

valid_release() { [[ "$1" =~ ^[0-9A-Za-z][0-9A-Za-z._-]{0,99}$ ]]; }

# One deploy at a time per install. The lock names its process, which an exec keeps.
LOCK="$ROOT/.deploy.lock"
take_lock() {
  mkdir -p "$ROOT"
  if ! mkdir "$LOCK" 2>/dev/null; then
    local pid
    pid="$(cat "$LOCK/pid" 2>/dev/null || true)"
    if [[ "$pid" != "$$" ]]; then
      if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
        echo "another deploy is running (process $pid)" >&2
        exit 75
      fi
      rm -rf "$LOCK"
      mkdir "$LOCK"
    fi
  fi
  echo $$ >"$LOCK/pid"
  trap 'rm -rf "$LOCK"' EXIT
}

if [[ "$MODE" == update ]]; then
  [[ -n "$INSTALLED" ]] || { echo "updates need an install made by scripts/install.sh" >&2; exit 1; }
  valid_release "$TARGET" || { echo "not a release id: $TARGET" >&2; exit 2; }
  if [[ "$OS" == Linux && -z "${MODELBOARD_UPDATE_UNIT:-}" ]]; then
    # Out of the API's unit, which this restarts. The unit's name keeps a second update out.
    setenv=(--setenv=MODELBOARD_UPDATE_UNIT=1 "--setenv=MODELBOARD_HOME=$ROOT"
      "--setenv=HOME=$HOME" "--setenv=PATH=$PATH")
    [[ -z "${XDG_CONFIG_HOME:-}" ]] || setenv+=("--setenv=XDG_CONFIG_HOME=$XDG_CONFIG_HOME")
    exec systemd-run --user --unit="$NAME-update" --collect --quiet "${setenv[@]}" \
      bash "$SCRIPT" --update "$TARGET"
  fi
  mkdir -p "$ROOT/logs"
  exec >>"$ROOT/logs/update.log" 2>&1
  echo "$(date): updating to $TARGET"
  take_lock
  if [[ "$(basename "$(readlink "$ROOT/current")")" == "$TARGET" ]]; then
    echo "already on $TARGET"
    exit 0
  fi
  HUB_LINK="${XDG_CONFIG_HOME:-$HOME/.config}/modelboard/hub-link.json"
  rm -rf "$ROOT/incoming"
  mkdir -p "$ROOT/incoming"
  ARCHIVE="$ROOT/incoming/source.tar.gz"
  # curl reads the address and the credential from its standard input, never the command line.
  "$NODE_BIN" -e '
    const link = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    const q = (s) => `"${s.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
    process.stdout.write(`url = ${q(`${link.hubUrl}/api/link/source.tar.gz`)}\n`);
    process.stdout.write(`header = ${q(`Authorization: Bearer ${link.credential}`)}\n`);
  ' "$HUB_LINK" | curl -fsS --config - -o "$ARCHIVE"
  MODE=archive
fi

if [[ "$MODE" == archive ]]; then
  [[ -f "$ARCHIVE" ]] || { echo "no such archive: $ARCHIVE" >&2; exit 2; }
  ARCHIVE="$(cd "$(dirname "$ARCHIVE")" && pwd -P)/$(basename "$ARCHIVE")"
  SHA="$(tar -tzf "$ARCHIVE" | awk -F/ 'NR == 1 { print $1 }')"
  valid_release "$SHA" || { echo "the archive has no release folder at its top" >&2; exit 1; }
  RELEASE="$ROOT/releases/$SHA"
  take_lock
  if [[ "$SCRIPT" != "$(cd "$RELEASE" 2>/dev/null && pwd -P)/scripts/deploy-local.sh" ]]; then
    if [[ ! -f "$RELEASE/.complete" ]]; then
      mkdir -p "$RELEASE"
      tar -xzf "$ARCHIVE" -C "$RELEASE" --strip-components=1
      cp "$ARCHIVE" "$RELEASE/source.tar.gz"
    fi
    rm -rf "$ROOT/incoming"
    # The release builds and serves itself with its own version of this script.
    exec bash "$RELEASE/scripts/deploy-local.sh" --archive "$RELEASE/source.tar.gz"
  fi
else
  REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  SHA="$(git -C "$REPO" rev-parse --short=12 "$REF^{commit}")"
  RELEASE="$ROOT/releases/$SHA"
  take_lock
  if [[ ! -f "$RELEASE/.complete" ]]; then
    mkdir -p "$RELEASE"
    rm -f "$RELEASE/source.tar.gz"
  fi
  if [[ ! -f "$RELEASE/source.tar.gz" ]]; then
    git -C "$REPO" archive --format=tar.gz --prefix="$SHA/" -o "$RELEASE/source.tar.gz.tmp" "$SHA"
    mv "$RELEASE/source.tar.gz.tmp" "$RELEASE/source.tar.gz"
    [[ -f "$RELEASE/.complete" ]] || tar -xzf "$RELEASE/source.tar.gz" -C "$RELEASE" --strip-components=1
  fi
fi

if [[ ! -f "$RELEASE/.complete" ]]; then
  echo "Building $SHA into $RELEASE"
  (
    cd "$RELEASE"
    "$PNPM" install --frozen-lockfile --prefer-offline
    # BUILD_WRAPPER: optional command that runs the build, e.g. under a memory limit.
    ${BUILD_WRAPPER:-} "$PNPM" build
    "$PNPM" --filter @modelboard/agent-host build
  )
  touch "$RELEASE/.complete"
fi

# The API's SQLite database: install.env's, the default on macOS, or DATABASE_PATH in the
# service definition. Nothing when the API uses PostgreSQL or names no database.
api_database() {
  if [[ -n "$INSTALLED" || "$OS" == Darwin ]]; then
    printf '%s\n' "$ROOT/data/modelboard.sqlite"
    return
  fi
  local env
  env="$(systemctl --user show -p Environment --value "$NAME.service" | tr ' ' '\n')"
  grep -q '^DATABASE_URL=' <<<"$env" && return
  sed -n 's/^DATABASE_PATH=//p' <<<"$env" | head -n 1
}

# The release's migrations run on a copy of the database before anything restarts.
DATABASE="$(api_database || true)"
if [[ -n "$DATABASE" && -f "$DATABASE" ]]; then
  if ! "${NODE_BIN:-node}" "$RELEASE/apps/server/dist/migration-check.js" "$DATABASE"; then
    echo "kept the running release: the migrations of $SHA fail on $DATABASE" >&2
    exit 1
  fi
else
  echo "skipped the migration check: no SQLite database to copy"
fi

# point_current <release folder>
point_current() {
  ln -sfn "$1" "$ROOT/current.tmp"
  if [[ "$OS" == Darwin ]]; then
    mv -fh "$ROOT/current.tmp" "$ROOT/current"
  else
    mv -T "$ROOT/current.tmp" "$ROOT/current"
  fi
  echo "current → $(basename "$1")"
}
PREVIOUS="$(readlink "$ROOT/current" 2>/dev/null || true)"
point_current "$RELEASE"

# The services' settings for an install made by scripts/install.sh, as NAME=value lines.
service_env() {
  printf '%s\n' NODE_ENV=production "PATH=$SERVICE_PATH" "DATABASE_PATH=$ROOT/data/modelboard.sqlite"
  local name
  for name in XDG_CONFIG_HOME AGENT_HOST_SOCKET AGENT_SOCKETS_DIR; do
    [[ -z "${!name:-}" ]] || printf '%s\n' "$name=${!name}"
  done
}
api_env() {
  service_env
  printf '%s\n' HOST=127.0.0.1 "PORT=$PORT" "STATIC_DIR=$ROOT/current/apps/web/dist" \
    "CLAUDE_BIN=$CLAUDE_BIN"
}
host_env() {
  service_env
  printf '%s\n' "CLAUDE_BIN=$CLAUDE_BIN" "WORKER_RELEASE_DIR=$ROOT/current" "WORKER_SHELL=$WORKER_SHELL"
}

# systemd unit values: specifiers (%) escaped; a quoted word for lists; ExecStart also expands $.
sd_raw() { printf '%s' "${1//%/%%}"; }
sd_word() {
  local s="${1//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//%/%%}"
  printf '"%s"' "$s"
}
sd_exec_word() {
  local s
  s="$(sd_word "$1")"
  printf '%s' "${s//\$/\$\$}"
}
sd_env() { while IFS= read -r line; do printf 'Environment=%s\n' "$(sd_word "$line")"; done; }

write_units() {
  local dir="${UNIT_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user}"
  mkdir -p "$dir"
  cat >"$dir/$NAME.service.tmp" <<EOF
# Written by scripts/deploy-local.sh from $(sd_raw "$INSTALL_ENV").
[Unit]
Description=Modelboard API (127.0.0.1:$PORT)

[Service]
WorkingDirectory=$(sd_raw "$ROOT/current")
$(api_env | sd_env)
ExecStart=$(sd_exec_word "$NODE_BIN") apps/server/dist/main.js
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
  cat >"$dir/$NAME-agent-host.service.tmp" <<EOF
# Written by scripts/deploy-local.sh from $(sd_raw "$INSTALL_ENV").
# Each agent runs in its own unit, modelboard-agent-<agentId>.service, so restarting the host
# never interrupts a turn.
[Unit]
Description=Modelboard agent host

[Service]
WorkingDirectory=$(sd_raw "$ROOT/current")
$(host_env | sd_env)
ExecStart=$(sd_exec_word "$NODE_BIN") apps/agent-host/dist/main.js
Restart=on-failure
RestartSec=3
KillMode=mixed
TimeoutStopSec=30

[Install]
WantedBy=default.target
EOF
  mv "$dir/$NAME.service.tmp" "$dir/$NAME.service"
  mv "$dir/$NAME-agent-host.service.tmp" "$dir/$NAME-agent-host.service"
  systemctl --user daemon-reload
  local scope=()
  [[ "$dir" != /run/* ]] || scope=(--runtime)
  systemctl --user enable --quiet ${scope[@]+"${scope[@]}"} "$NAME.service" "$NAME-agent-host.service"
}

xml() {
  local s="${1//&/&amp;}"
  s="${s//</&lt;}"
  printf '%s' "${s//>/&gt;}"
}
plist_env() {
  while IFS= read -r line; do
    printf '    <key>%s</key>\n    <string>%s</string>\n' "$(xml "${line%%=*}")" "$(xml "${line#*=}")"
  done
}
# plist <label> <log name> <entry> <more keys> <environment entries>
plist() {
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by scripts/deploy-local.sh from $(xml "$INSTALL_ENV"). -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$(xml "$1")</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$NODE_BIN")</string>
    <string>$3</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml "$ROOT/current")</string>
  <key>EnvironmentVariables</key>
  <dict>
$5
  </dict>
  <key>StandardOutPath</key>
  <string>$(xml "$ROOT/logs/$2.log")</string>
  <key>StandardErrorPath</key>
  <string>$(xml "$ROOT/logs/$2.log")</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
$4
</dict>
</plist>
EOF
}
write_plists() {
  local agents="$HOME/Library/LaunchAgents"
  plist "$NAME.api" api apps/server/dist/main.js '' "$(api_env | plist_env)" \
    >"$agents/$NAME.api.plist"
  # Stopping or restarting the host must leave its agent workers running.
  plist "$NAME.agent-host" agent-host apps/agent-host/dist/main.js \
    "$(printf '  <key>AbandonProcessGroup</key>\n  <true/>\n  <key>ExitTimeOut</key>\n  <integer>30</integer>')" \
    "$(host_env | plist_env)" >"$agents/$NAME.agent-host.plist"
}

# The API's port: install.env's, or the one in the service definition.
api_port() {
  if [[ -n "$INSTALLED" ]]; then
    printf '%s\n' "$PORT"
  elif [[ "$OS" == Darwin ]]; then
    grep -oE '(^|[^A-Z_])PORT=[0-9]+' "$HOME/Library/LaunchAgents/$NAME.api.plist" |
      grep -oE '[0-9]+$' | head -n 1
  else
    systemctl --user show -p Environment --value "$NAME.service" | tr ' ' '\n' |
      sed -n 's/^PORT=\([0-9][0-9]*\)$/\1/p' | head -n 1
  fi
}

# Waits for the API to answer its health check; fails after MODELBOARD_HEALTH_TIMEOUT seconds.
api_healthy() {
  local deadline=$((SECONDS + ${MODELBOARD_HEALTH_TIMEOUT:-120}))
  while ((SECONDS < deadline)); do
    curl -fsS --max-time 2 -o /dev/null "http://127.0.0.1:$API_PORT/api/health" 2>/dev/null &&
      return 0
    sleep 1
  done
  return 1
}

if [[ "$OS" == Darwin ]]; then
  mkdir -p "$ROOT/data" "$ROOT/logs" "$HOME/Library/LaunchAgents"
  # restart_services <release folder whose service definitions to use>
  restart_services() {
    if [[ -n "$INSTALLED" ]]; then
      write_plists
    else
      for label in modelboard.api modelboard.agent-host; do
        cp "$1/deploy/$label.plist" "$HOME/Library/LaunchAgents/$label.plist"
      done
    fi
    local domain label plist
    domain="gui/$(id -u)"
    for label in "$NAME.api" "$NAME.agent-host"; do
      plist="$HOME/Library/LaunchAgents/$label.plist"
      launchctl bootout "$domain/$label" 2>/dev/null || true
      # bootout returns before the job is gone, and bootstrap fails until it is.
      for _ in {1..200}; do
        launchctl print "$domain/$label" >/dev/null 2>&1 || break
        sleep 0.2
      done
      launchctl bootstrap "$domain" "$plist"
    done
  }

  # Release folders that running agent workers run from (the entry on their command line).
  releases_in_use() {
    ps -axww -o command= |
      sed -n 's|^[^ ]* \(.*\)/apps/agent-host/dist/worker\.js --agent .*|\1|p'
  }
else
  restart_services() {
    if [[ -n "$INSTALLED" ]]; then
      write_units
    else
      systemctl --user daemon-reload
    fi
    systemctl --user restart "$NAME.service" "$NAME-agent-host.service"
  }

  # Release folders that running agent workers run from (their units' working directory).
  releases_in_use() {
    systemctl --user list-units --type=service --state=active --plain --no-legend \
      'modelboard-agent-????????-*' | awk '{print $1}' | while read -r unit; do
      pid="$(systemctl --user show -p MainPID --value "$unit")"
      [[ "$pid" != 0 ]] && readlink -f "/proc/$pid/cwd" || true
    done
  }
fi
restart_services "$RELEASE"
echo "restarted the API and the agent host"

# A release that does not come up gives way to the one it replaced: it may fail at startup,
# e.g. on a database a later release migrated, and its services would restart without end.
API_PORT="$(api_port || true)"
if [[ -z "$API_PORT" ]] || ! command -v curl >/dev/null; then
  echo "skipped the health check: no API port in the service definition, or no curl"
elif api_healthy; then
  echo "the API answers on port $API_PORT"
else
  echo "the API did not answer on port $API_PORT" >&2
  if [[ -n "$PREVIOUS" && -f "$PREVIOUS/.complete" && ! "$PREVIOUS" -ef "$RELEASE" ]]; then
    point_current "$PREVIOUS"
    restart_services "$PREVIOUS"
    if api_healthy; then
      echo "rolled back to $(basename "$PREVIOUS")" >&2
    else
      echo "rolled back to $(basename "$PREVIOUS"), whose API does not answer either" >&2
    fi
  fi
  exit 1
fi

IN_USE="$(releases_in_use)"

# Keep the five newest releases, the current one, and every one a running agent uses.
ls -1dt "$ROOT"/releases/*/ | tail -n +6 | while read -r old; do
  dir="$(cd "$old" && pwd -P)"
  [[ "$dir" == "$(cd "$ROOT/current" && pwd -P)" ]] && continue
  if grep -qxF "$dir" <<<"$IN_USE"; then
    echo "kept $(basename "$dir"): a running agent uses it"
    continue
  fi
  if command -v trash >/dev/null; then trash "$old"; else rm -rf "$old"; fi
done
