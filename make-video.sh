#!/usr/bin/env bash
# Usage: ./make-video.sh recording.mkv clip.txt [final.mp4]
#    or: ./make-video.sh goal.clj [final.mp4]
#    or: ./make-video.sh goal.ast.json [final.mp4]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$here/run-python.sh" -m make_video "$@"
