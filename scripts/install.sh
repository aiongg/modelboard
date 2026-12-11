#!/bin/sh
# Installs Modelboard on this computer and connects it to a hub, the Modelboard whose board
# shows it. The hub serves this script with its own address filled in:
#
#   curl -fsSL <hub>/api/link/install.sh | sh -s -- <pairing code>
#
# The source comes from the hub (the release it runs). Builds it into ~/.local/share/modelboard
# as scripts/deploy-local.sh does, runs it as user services (launchd on macOS, systemd --user on
# Linux) and pairs with the hub. Safe to run again, also over an install made with
# deploy-local.sh. The services get absolute paths to node and claude and the PATH of your
# interactive shell, recorded in install.env, so they do not depend on your shell's startup files.
#
# Environment:
#   MODELBOARD_NAME     this computer's name on the hub (default: its host name)
#   MODELBOARD_HOME     install folder (default ~/.local/share/modelboard)
#   MODELBOARD_PORT     local port of its API (default 8520)
#   MODELBOARD_HUB      the hub's address, when this script did not come from the hub
#   MODELBOARD_NODE_DIRS  folders (colon-separated) searched for node after PATH, instead of the usual ones
# For a second install beside another one: MODELBOARD_SERVICE (prefix of the service names,
# default modelboard), MODELBOARD_UNIT_DIR (Linux: where the units go), and AGENT_HOST_SOCKET,
# AGENT_SOCKETS_DIR and XDG_CONFIG_HOME, which the services keep.
set -eu

HUB=${MODELBOARD_HUB:-'__MODELBOARD_HUB__'}

die() {
  printf 'modelboard: %s\n' "$*" >&2
  exit 1
}

CODE=${1:-}
[ -n "$CODE" ] || die "usage: curl -fsSL <hub>/api/link/install.sh | sh -s -- <pairing code>"
case $HUB in
  __*__ | '') die "set MODELBOARD_HUB to the hub's address (this script did not come from a hub)" ;;
esac
HUB=${HUB%/}

OS=$(uname -s)
case $OS in
  Darwin | Linux) ;;
  *) die "Modelboard installs on macOS and Linux only." ;;
esac

ROOT=${MODELBOARD_HOME:-$HOME/.local/share/modelboard}
LOG=$ROOT/logs/install.log
mkdir -p "$ROOT/logs"

# A setting from an earlier run of this script, so running it again keeps it.
earlier() {
  [ -f "$ROOT/install.env" ] || return 0
  sed -n "s/^$1='\\(.*\\)'\$/\\1/p" "$ROOT/install.env" | sed "s/'\\\\''/'/g"
}
PORT=${MODELBOARD_PORT:-$(earlier PORT)}
PORT=${PORT:-8520}
SERVICE_NAME=${MODELBOARD_SERVICE:-$(earlier SERVICE_NAME)}
SERVICE_NAME=${SERVICE_NAME:-modelboard}
UNIT_DIR=${MODELBOARD_UNIT_DIR:-$(earlier UNIT_DIR)}
XDG_CONFIG_HOME=${XDG_CONFIG_HOME:-$(earlier XDG_CONFIG_HOME)}
AGENT_HOST_SOCKET=${AGENT_HOST_SOCKET:-$(earlier AGENT_HOST_SOCKET)}
AGENT_SOCKETS_DIR=${AGENT_SOCKETS_DIR:-$(earlier AGENT_SOCKETS_DIR)}

# The PATH your interactive shell sets up: node and claude may be found only there (Homebrew,
# asdf or nvm set up in .zshrc), and `claude` may be a shell function.
LOGIN_SHELL=${SHELL:-/bin/sh}
[ -x "$LOGIN_SHELL" ] || LOGIN_SHELL=/bin/sh
case ${LOGIN_SHELL##*/} in
  fish) show_path='printf "\n@MODELBOARD_PATH@%s\n" (string join : $PATH)' ;;
  *) show_path='printf "\n@MODELBOARD_PATH@%s\n" "$PATH"' ;;
esac
shell_path() {
  "$LOGIN_SHELL" "$1" "$show_path" </dev/null 2>/dev/null | sed -n 's/^@MODELBOARD_PATH@//p' | tail -n 1
}
SHELL_PATH=$(shell_path -ilc) || SHELL_PATH=
[ -n "$SHELL_PATH" ] || SHELL_PATH=$(shell_path -lc) || SHELL_PATH=
SEARCH_PATH=$SHELL_PATH:$PATH

# Every executable file `name` in SEARCH_PATH, in order; shell functions and aliases do not count.
find_all_exes() {
  _ifs=$IFS
  IFS=:
  set -f
  for _dir in $SEARCH_PATH; do
    case $_dir in /*) ;; *) continue ;; esac
    if [ -f "$_dir/$1" ] && [ -x "$_dir/$1" ]; then
      printf '%s\n' "$_dir/$1"
    fi
  done
  set +f
  IFS=$_ifs
}

# The first executable file `name` in SEARCH_PATH.
find_exe() {
  _first=$(find_all_exes "$1" | head -n 1)
  [ -n "$_first" ] || return 1
  printf '%s\n' "$_first"
}

# Every node worth trying, in order: those on PATH, then the usual install places, including
# fnm and nvm version folders (MODELBOARD_NODE_DIRS replaces the usual places).
node_candidates() {
  find_all_exes node
  if [ -n "${MODELBOARD_NODE_DIRS+x}" ]; then
    _dirs=$MODELBOARD_NODE_DIRS
  else
    _dirs="/opt/homebrew/bin:/usr/local/bin:/usr/bin"
    for _d in "$HOME"/.local/share/fnm/node-versions/*/installation/bin \
      "$HOME"/.nvm/versions/node/*/bin "$HOME"/.local/share/nvm/*/bin; do
      [ -d "$_d" ] && _dirs="$_dirs:$_d"
    done
  fi
  _ifs=$IFS
  IFS=:
  set -f
  for _dir in $_dirs; do
    [ -f "$_dir/node" ] && [ -x "$_dir/node" ] && printf '%s\n' "$_dir/node"
  done
  set +f
  IFS=$_ifs
}

missing=
need() {
  missing="$missing
  - $*"
}

# The node to use: the newest of version 24 or later among the candidates. A version manager's
# shim gives way to the node it runs (process.execPath).
NODE_BIN=
found=
best=
tab=$(printf '\t')
for node in $(node_candidates | awk '!seen[$0]++'); do
  real=$("$node" -p 'process.execPath' 2>/dev/null) || real=
  version=$([ -n "$real" ] && "$real" -p 'process.versions.node' 2>/dev/null) || version=
  if [ -z "$version" ]; then
    found="$found
    $node: does not run"
    continue
  fi
  case $found in *"$tab$real$tab"*) continue ;; esac
  found="$found
    $node: version $version$tab$real$tab"
  [ "${version%%.*}" -ge 24 ] 2>/dev/null && best="$best$version$tab$real
"
done
if [ -n "$best" ]; then
  NODE_BIN=$(printf '%s' "$best" | sort -s -t . -k1,1nr -k2,2nr -k3,3nr | head -n 1 | cut -f2)
elif [ -n "$found" ]; then
  need "Node.js 24 or later: none of the node commands found is new enough:$(printf '%s' "$found" | sed "s/$tab[^$tab]*$tab\$//")
    Install a newer one from https://nodejs.org or with your version manager."
else
  need "Node.js 24 or later: no node command found. Install it from https://nodejs.org or with Homebrew (brew install node)."
fi
CLAUDE_BIN=$(find_exe claude) ||
  need "Claude Code: no claude command found. Install it with: curl -fsSL https://claude.ai/install.sh | bash"
command -v curl >/dev/null 2>&1 || need "curl"
command -v tar >/dev/null 2>&1 || need "tar"
command -v bash >/dev/null 2>&1 || need "bash"
if [ "$OS" = Linux ]; then
  systemctl --user show-environment >/dev/null 2>&1 ||
    need "systemd user services: systemctl --user does not work for this user."
fi
if [ -n "$missing" ]; then
  printf 'Modelboard cannot be installed yet. It needs:%s\nThen run this command again.\n' "$missing" >&2
  exit 1
fi

# pnpm builds the release; without one on PATH, a private copy goes into the install folder.
if ! PNPM_BIN=$(find_exe pnpm); then
  PNPM_BIN=$ROOT/tools/bin/pnpm
  if [ ! -x "$PNPM_BIN" ]; then
    PATH="${NODE_BIN%/*}:$PATH" "${NODE_BIN%/*}/npm" install --global --prefix "$ROOT/tools" pnpm \
      >>"$LOG" 2>&1 || die "installing pnpm failed; see $LOG"
  fi
fi

# Agents start in a login shell, which gives them your environment.
case ${LOGIN_SHELL##*/} in
  zsh | bash | sh | dash | ksh) WORKER_SHELL=$LOGIN_SHELL ;;
  *) WORKER_SHELL=/bin/sh ;;
esac

# node's and pnpm's folders first, then your shell's PATH, absolute entries only, each once.
SERVICE_PATH=$(printf '%s' "${NODE_BIN%/*}:${PNPM_BIN%/*}:${SHELL_PATH:-$PATH}" |
  awk -v RS=: -v ORS=: '/^\// && !seen[$0]++' | sed 's/:$//')

quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}
setting() {
  [ -n "$2" ] && printf '%s=%s\n' "$1" "$(quote "$2")"
  return 0
}
{
  echo "# Written by scripts/install.sh; scripts/deploy-local.sh makes the services from it."
  setting NODE_BIN "$NODE_BIN"
  setting PNPM_BIN "$PNPM_BIN"
  setting CLAUDE_BIN "$CLAUDE_BIN"
  setting SERVICE_PATH "$SERVICE_PATH"
  setting WORKER_SHELL "$WORKER_SHELL"
  setting PORT "$PORT"
  setting SERVICE_NAME "$SERVICE_NAME"
  setting UNIT_DIR "$UNIT_DIR"
  setting XDG_CONFIG_HOME "$XDG_CONFIG_HOME"
  setting AGENT_HOST_SOCKET "$AGENT_HOST_SOCKET"
  setting AGENT_SOCKETS_DIR "$AGENT_SOCKETS_DIR"
} >"$ROOT/install.env.tmp"
mv "$ROOT/install.env.tmp" "$ROOT/install.env"

PATH=$SERVICE_PATH
export PATH
[ -z "$XDG_CONFIG_HOME" ] || export XDG_CONFIG_HOME

printf 'Installing Modelboard from %s; this takes a few minutes.\n' "$HUB"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/modelboard.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
status=$(curl -sS -o "$tmp/source.tar.gz" -w '%{http_code}' \
  -H "X-Modelboard-Pairing-Code: $CODE" "$HUB/api/link/source.tar.gz") ||
  die "cannot reach the hub at $HUB"
case $status in
  200) ;;
  401) die "the hub does not accept this code; it may be used or expired. Make a new one on the hub." ;;
  429) die "too many attempts; wait a minute and run the command again" ;;
  404) die "the hub runs from a development checkout and has no release to install" ;;
  *) die "the hub answered $status" ;;
esac

mkdir "$tmp/src"
tar -xzf "$tmp/source.tar.gz" -C "$tmp/src"
set -- "$tmp"/src/*/scripts/deploy-local.sh
[ -f "$1" ] || die "the hub sent an archive without scripts/deploy-local.sh"
printf '\n%s: installing from %s\n' "$(date)" "$HUB" >>"$LOG"
if ! MODELBOARD_HOME=$ROOT bash "$1" --archive "$tmp/source.tar.gz" >>"$LOG" 2>&1; then
  tail -n 15 "$LOG" >&2
  die "the build failed or Modelboard did not start; the full log is in $LOG"
fi

NAME=${MODELBOARD_NAME:-$(hostname -s 2>/dev/null || hostname)}
NAME=${NAME%.local}
if ! out=$(cd "$ROOT/current" &&
  "$PNPM_BIN" --silent --filter @modelboard/server run hub connect "$HUB" "$CODE" "$NAME" 2>&1); then
  printf '%s\n' "$out" >&2
  die "pairing with the hub failed"
fi

printf 'Modelboard is installed and connected to %s as "%s".\n' "$HUB" "$NAME"
