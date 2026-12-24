#!/usr/bin/env bash
# Usage: ./stage.sh recording.mkv cuts.txt [staged.mp4]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$here/run-python.sh" -m pipeline.stage "$@"
