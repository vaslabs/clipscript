#!/usr/bin/env bash
# Usage: ./check.sh goal.clj    (or goal.ast.json)
# Validates a script without making the video.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$here/run-python.sh" -m advanced.check "$@"
