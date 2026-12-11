#!/usr/bin/env bash
# Build a committed version of Modelboard into its own release folder and serve it
# on a local port. The working tree stays free for development.
#
#   scripts/deploy-local.sh [<git-ref>] [--restart-host]
#
# The agent host restarts only with --restart-host, or when its build changed:
# restarting it interrupts running agent turns.
set -euo pipefail

REF=HEAD
RESTART_HOST=auto
for arg in "$@"; do
  case "$arg" in
    --restart-host) RESTART_HOST=yes ;;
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
    build-slot --pool pnpm build
    pnpm --filter @modelboard/agent-host build
  )
  touch "$RELEASE/.complete"
fi

host_hash() { sha256sum "$1/apps/agent-host/dist/main.js" 2>/dev/null | cut -d' ' -f1; }
PREVIOUS="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
if [[ "$RESTART_HOST" == auto ]]; then
  if [[ -z "$PREVIOUS" || "$(host_hash "$PREVIOUS")" != "$(host_hash "$RELEASE")" ]]; then
    RESTART_HOST=yes
  else
    RESTART_HOST=no
  fi
fi

ln -sfn "$RELEASE" "$ROOT/current.tmp" && mv -T "$ROOT/current.tmp" "$ROOT/current"
echo "current → $SHA"

systemctl --user restart modelboard.service
if [[ "$RESTART_HOST" == yes ]]; then
  systemctl --user restart modelboard-agent-host.service
  echo "restarted the API and the agent host"
else
  echo "restarted the API (agent host unchanged, left running)"
fi

# Keep the five newest releases.
ls -1dt "$ROOT"/releases/*/ | tail -n +6 | while read -r old; do
  [[ "$(readlink -f "$old")" == "$(readlink -f "$ROOT/current")" ]] || trash "$old"
done
