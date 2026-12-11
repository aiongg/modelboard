#!/usr/bin/env bash
# Removes a Modelboard install made by scripts/install.sh or scripts/deploy-local.sh: the
# services (launchd agents on macOS, systemd user units on Linux), this install's running agent
# workers, the install folder and the hub link file. The database (data/) and the other files in
# the config folder stay unless --purge is given (which removes the database only).
#
#   ~/.local/share/modelboard/current/scripts/uninstall.sh [--yes] [--purge] [--force]
#
# MODELBOARD_HOME names another install folder (default ~/.local/share/modelboard). The service
# names, unit folder and config folder come from its install.env. An install without install.env
# (made by deploy-local.sh with the default services) is refused unless --force is given.
# Safe to run again.
set -euo pipefail

YES= PURGE= FORCE=
for arg in "$@"; do
  case "$arg" in
    --yes | -y) YES=1 ;;
    --purge) PURGE=1 ;;
    --force) FORCE=1 ;;
    -h | --help)
      sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "usage: uninstall.sh [--yes] [--purge] [--force]" >&2
      exit 2
      ;;
  esac
done

die() {
  printf 'modelboard: %s\n' "$*" >&2
  exit 1
}

OS="$(uname -s)"
[[ "$OS" == Darwin || "$OS" == Linux ]] || die "Modelboard installs on macOS and Linux only."
[[ -n "${HOME:-}" && "$HOME" == /* ]] || die "HOME is not set to an absolute path."

# Trailing slashes off, so the checks below compare like with like.
strip_slashes() {
  local p="$1"
  while [[ "$p" == */ && "$p" != / ]]; do p="${p%/}"; done
  printf '%s' "$p"
}
HOME_DIR="$(strip_slashes "$HOME")"
ROOT="$(strip_slashes "${MODELBOARD_HOME-$HOME_DIR/.local/share/modelboard}")"
[[ -n "$ROOT" && "$ROOT" == /* ]] || die "MODELBOARD_HOME must be an absolute path (got '$ROOT')."
case "$ROOT" in
  *'/../'* | */.. | */./* | */.) die "MODELBOARD_HOME must not contain . or .. parts (got '$ROOT')." ;;
  / | "$HOME_DIR" | "$HOME_DIR/.local" | "$HOME_DIR/.local/share" | "$HOME_DIR/.config" | \
    /home | /Users | /root | /usr | /etc | /var | /opt | /tmp | /bin | /lib | /sbin)
    die "refusing to remove '$ROOT'."
    ;;
esac
# The install folder must not contain the home folder.
[[ "$HOME_DIR/" != "$ROOT"/* ]] || die "refusing to remove '$ROOT': it contains your home folder."

[[ ! -e "$ROOT" || -d "$ROOT" ]] || die "$ROOT is not a folder."
# Nothing but data/ left: an earlier run already removed the install.
if [[ -d "$ROOT" && ! -f "$ROOT/install.env" && -z "$PURGE" && -z "$FORCE" ]] &&
  [[ -z "$(find "$ROOT/" -mindepth 1 -maxdepth 1 ! -name data 2>/dev/null | head -n 1)" ]]; then
  echo "Already uninstalled. Your database folder is still in $ROOT/data."
  exit 0
fi
if [[ -d "$ROOT" && ! -f "$ROOT/install.env" && -z "$FORCE" &&
  -n "$(find "$ROOT/" -mindepth 1 -maxdepth 1 ! -name data 2>/dev/null | head -n 1)" ]]; then
  die "$ROOT has no install.env, so its services cannot be told apart from a development setup. Run with --force to uninstall it anyway."
fi

SERVICE_NAME= UNIT_DIR= PNPM_BIN= SERVICE_PATH=
INSTALL_XDG=
if [[ -f "$ROOT/install.env" ]]; then
  # shellcheck source=/dev/null
  source "$ROOT/install.env"
  INSTALL_XDG="${XDG_CONFIG_HOME:-}"
fi
NAME="${SERVICE_NAME:-modelboard}"
[[ "$NAME" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "unusable service name '$NAME' in install.env."
CONFIG_HOME="$(strip_slashes "${INSTALL_XDG:-${XDG_CONFIG_HOME:-$HOME_DIR/.config}}")"
CONFIG_DIR="$CONFIG_HOME/modelboard"
LINK_FILE="$CONFIG_DIR/hub-link.json"
UNIT_FOLDER="${UNIT_DIR:-$CONFIG_HOME/systemd/user}"
AGENTS_DIR="$HOME_DIR/Library/LaunchAgents"
DATA_DIR="$ROOT/data"

if [[ "$OS" == Darwin ]]; then
  SERVICE_FILES=("$AGENTS_DIR/$NAME.api.plist" "$AGENTS_DIR/$NAME.agent-host.plist")
else
  SERVICE_FILES=("$UNIT_FOLDER/$NAME.service" "$UNIT_FOLDER/$NAME-agent-host.service")
fi

if [[ ! -d "$ROOT" && ! -f "$LINK_FILE" ]] && ! ls "${SERVICE_FILES[@]}" >/dev/null 2>&1; then
  echo "Nothing to remove: $ROOT does not exist."
  exit 0
fi

echo "This removes the Modelboard install in $ROOT:"
if [[ "$OS" == Darwin ]]; then
  echo "  - the launchd agents $NAME.api and $NAME.agent-host, and the agent workers running from it"
else
  echo "  - the systemd user units $NAME.service and $NAME-agent-host.service, and the agent workers running from it"
fi
[[ ! -f "$LINK_FILE" ]] || echo "  - the hub link $LINK_FILE (after disconnecting from the hub)"
if [[ -n "$PURGE" ]]; then
  echo "  - the install folder with its database ($DATA_DIR)"
else
  echo "  - the install folder, except its database ($DATA_DIR), which stays"
fi
echo "Other files in $CONFIG_DIR stay."
if [[ -z "$YES" ]]; then
  [[ -t 0 ]] || die "not a terminal: pass --yes to go ahead."
  read -r -p "Go ahead? [y/N] " answer
  [[ "$answer" == y || "$answer" == Y || "$answer" == yes ]] || die "cancelled."
fi

# 1. Hub link. Never fails the uninstall.
disconnect() {
  cd "$ROOT/current"
  [[ -z "$SERVICE_PATH" ]] || export PATH="$SERVICE_PATH:$PATH"
  [[ -z "$INSTALL_XDG" ]] || export XDG_CONFIG_HOME="$INSTALL_XDG"
  "${PNPM_BIN:-pnpm}" --silent --filter @modelboard/server run hub disconnect
}
if [[ -f "$LINK_FILE" ]]; then
  if [[ -d "$ROOT/current/apps/server" ]] && (disconnect </dev/null >/dev/null 2>&1); then
    echo "disconnected from the hub (the hub still lists this computer until you remove it there)"
  else
    echo "could not run hub disconnect; the link file is removed below"
  fi
fi

# 2. Services and this install's agent workers.
stop_workers_linux() {
  local unit pid cwd
  systemctl --user list-units --type=service --all --plain --no-legend \
    'modelboard-agent-????????-*' 2>/dev/null | awk '{print $1}' | while read -r unit; do
    [[ -n "$unit" ]] || continue
    pid="$(systemctl --user show -p MainPID --value "$unit" 2>/dev/null || echo 0)"
    [[ "$pid" =~ ^[0-9]+$ && "$pid" != 0 ]] || continue
    cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
    case "$cwd" in
      "$ROOT" | "$ROOT"/*)
        echo "stopping $unit"
        systemctl --user stop "$unit" 2>/dev/null || true
        ;;
    esac
  done
}
stop_workers_mac() {
  local pid
  # Detached workers run `<shell> ... <release>/apps/agent-host/dist/worker.js --agent <id>`.
  { ps -axww -o pid=,command= || true; } | grep -F -- "$ROOT/" |
    grep -F -- "/apps/agent-host/dist/worker.js --agent" | awk '{print $1}' | while read -r pid; do
    echo "stopping agent worker $pid"
    kill "$pid" 2>/dev/null || true
  done
}

if [[ "$OS" == Darwin ]]; then
  for label in "$NAME.api" "$NAME.agent-host"; do
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  done
  stop_workers_mac
else
  # The services first, so that no new workers start.
  systemctl --user disable --now "$NAME.service" "$NAME-agent-host.service" 2>/dev/null || true
  stop_workers_linux
fi
for f in "${SERVICE_FILES[@]}"; do
  if [[ -e "$f" || -L "$f" ]]; then
    rm -f -- "$f"
    echo "removed $f"
  fi
done
if [[ "$OS" == Linux ]]; then
  systemctl --user daemon-reload 2>/dev/null || true
  systemctl --user reset-failed "$NAME.service" "$NAME-agent-host.service" 2>/dev/null || true
fi

# 3. Files.
if [[ -f "$LINK_FILE" || -L "$LINK_FILE" ]]; then
  rm -f -- "$LINK_FILE"
  echo "removed $LINK_FILE"
fi
KEPT=
if [[ -d "$ROOT" ]]; then
  if [[ -n "$PURGE" ]]; then
    rm -rf -- "$ROOT"
    echo "removed $ROOT"
  else
    # Everything in the install folder but data/.
    find "$ROOT/" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf -- {} +
    if [[ -d "$DATA_DIR" ]]; then
      KEPT=1
    else
      rmdir "$ROOT" 2>/dev/null || true
    fi
    echo "removed the install in $ROOT"
  fi
fi
rmdir "$CONFIG_DIR" 2>/dev/null || true

echo "Modelboard is uninstalled."
[[ -z "$KEPT" ]] || echo "Kept your database folder: $DATA_DIR (delete it, or run again with --purge, to remove it)."
[[ ! -d "$CONFIG_DIR" ]] || echo "Kept the other files in the config folder: $CONFIG_DIR"
