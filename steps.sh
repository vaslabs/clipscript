#!/usr/bin/env bash
# Usage: ./steps.sh
# Lists every step a .clj script can use.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$here/run-python.sh" -m advanced.steps "$@"
