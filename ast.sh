#!/usr/bin/env bash
# Usage: ./ast.sh goal.clj > goal.ast.json
# Prints a script's syntax tree as JSON, for other programs. See docs/ast.md.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$here/run-python.sh" -m advanced.ast "$@"
