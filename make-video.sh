#!/usr/bin/env bash
# Usage: ./make-video.sh recording.mkv cuts.txt captions.txt [final.mp4]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$here/run-python.sh" -m pipeline.make "$@"
