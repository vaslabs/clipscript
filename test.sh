#!/usr/bin/env bash
# Usage: ./test.sh [unittest options]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
exec bash ./run-python.sh -m unittest "$@"
