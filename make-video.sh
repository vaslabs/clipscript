#!/usr/bin/env bash
# Usage: ./make-video.sh recording.mkv cuts.txt captions.txt [final.mp4]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHONPATH="$here" exec python3 -m pipeline.make "$@"
