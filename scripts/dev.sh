#!/usr/bin/env bash
# Local run with the live model. Loads the model settings from an env file without printing them.
# Usage: DARKROOM_ENV=/path/to/.env scripts/dev.sh   (or put the path in local/env.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f local/env.sh ] && . local/env.sh
if [ -n "${DARKROOM_ENV:-}" ] && [ -f "$DARKROOM_ENV" ]; then set -a; . "$DARKROOM_ENV"; set +a; fi
export OPENUI_TELEMETRY_DISABLED=1
exec nice -n 10 npx next dev -p "${PORT:-3210}"
