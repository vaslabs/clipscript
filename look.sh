#!/usr/bin/env bash
# Usage: ./look.sh video.mp4 [00:10-00:20] [-o look.jpg]
# Stills with their times on them, in one picture.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec bash "$here/run-python.sh" -m pipeline.look "$@"
