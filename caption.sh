#!/usr/bin/env bash
# Usage: ./caption.sh staged.mp4 captions.txt [final.mp4]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHONPATH="$here" exec python3 -m pipeline.caption "$@"
