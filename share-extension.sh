#!/usr/bin/env bash
# Usage: ./share-extension.sh [--check] old-film [numpy==2.4.6 ...]
# Proposes a personal extension to everyone, as a pull request on GitHub.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$here/run-python.sh" -m advanced.share "$@"
