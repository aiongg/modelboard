#!/usr/bin/env bash
# Build a committed version of Modelboard into its own release folder and serve it
# on a local port. The working tree stays free for development.
#
#   scripts/deploy-local.sh [<git-ref>]
#
# Restarts the API and the agent host. Running agents keep going: each one runs on the
# release it started with, in its own unit (modelboard-agent-<agentId>) on Linux and its own
# process group on macOS, and the new host adopts it. Release folders that a running agent
# uses are never pruned.
#
# On macOS it also installs the launchd agents from deploy/*.plist, which expect the
# default MODELBOARD_HOME.
set -euo pipefail

OS="$(uname -s)"
REF=HEAD
for arg in "$@"; do
  case "$arg" in
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) REF="$arg" ;;
  esac
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="${MODELBOARD_HOME:-$HOME/.local/share/modelboard}"
SHA="$(git -C "$REPO" rev-parse --short=12 "$REF^{commit}")"
RELEASE="$ROOT/releases/$SHA"

if [[ ! -f "$RELEASE/.complete" ]]; then
  echo "Building $SHA into $RELEASE"
  mkdir -p "$RELEASE"
  git -C "$REPO" archive "$SHA" | tar -x -C "$RELEASE"
  (
    cd "$RELEASE"
    pnpm install --frozen-lockfile --prefer-offline
    # BUILD_WRAPPER: optional command that runs the build, e.g. under a memory limit.
    ${BUILD_WRAPPER:-} pnpm build
    pnpm --filter @modelboard/agent-host build
  )
  touch "$RELEASE/.complete"
fi

ln -sfn "$RELEASE" "$ROOT/current.tmp"
if [[ "$OS" == Darwin ]]; then
  mv -fh "$ROOT/current.tmp" "$ROOT/current"
else
  mv -T "$ROOT/current.tmp" "$ROOT/current"
fi
echo "current → $SHA"

if [[ "$OS" == Darwin ]]; then
  mkdir -p "$ROOT/data" "$ROOT/logs" "$HOME/Library/LaunchAgents"
  domain="gui/$(id -u)"
  for label in modelboard.api modelboard.agent-host; do
    plist="$HOME/Library/LaunchAgents/$label.plist"
    cp "$RELEASE/deploy/$label.plist" "$plist"
    launchctl bootout "$domain/$label" 2>/dev/null || true
    # bootout returns before the job is gone, and bootstrap fails until it is.
    for _ in {1..200}; do
      launchctl print "$domain/$label" >/dev/null 2>&1 || break
      sleep 0.2
    done
    launchctl bootstrap "$domain" "$plist"
  done

  # Release folders that running agent workers run from (the entry on their command line).
  releases_in_use() {
    ps -axww -o command= |
      sed -n 's|^[^ ]* \(.*\)/apps/agent-host/dist/worker\.js --agent .*|\1|p'
  }
else
  systemctl --user daemon-reload
  systemctl --user restart modelboard.service modelboard-agent-host.service

  # Release folders that running agent workers run from (their units' working directory).
  releases_in_use() {
    systemctl --user list-units --type=service --state=active --plain --no-legend \
      'modelboard-agent-????????-*' | awk '{print $1}' | while read -r unit; do
      pid="$(systemctl --user show -p MainPID --value "$unit")"
      [[ "$pid" != 0 ]] && readlink -f "/proc/$pid/cwd" || true
    done
  }
fi
echo "restarted the API and the agent host"
IN_USE="$(releases_in_use)"

# Keep the five newest releases, the current one, and every one a running agent uses.
ls -1dt "$ROOT"/releases/*/ | tail -n +6 | while read -r old; do
  dir="$(readlink -f "$old")"
  [[ "$dir" == "$(readlink -f "$ROOT/current")" ]] && continue
  if grep -qxF "$dir" <<<"$IN_USE"; then
    echo "kept $(basename "$dir"): a running agent uses it"
    continue
  fi
  trash "$old"
done
