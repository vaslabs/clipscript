#!/usr/bin/env bash
# Used by the other scripts: runs Python inside the project's own .venv,
# creating or refreshing it when needed. Nothing is installed system-wide.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
venv="$here/.venv"

fail() { echo "error: $*" >&2; exit 1; }

command -v python3 >/dev/null || fail "Python 3 is not installed"
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null \
    || fail "ffmpeg is not installed"

# Changes when either the system's Python or the requirements change.
wanted="$(python3 --version; cat "$here/requirements.txt")"
ready() { [ -x "$venv/bin/python" ] && [ "$(cat "$venv/.ready" 2>/dev/null)" = "$wanted" ]; }

if ! ready; then
    # Two scripts started together must not both build it.
    exec 9>"$here/.venv.lock"
    if command -v flock >/dev/null; then flock 9; fi
    if ! ready; then
        echo "Setting up .venv..." >&2
        python3 -m venv --clear "$venv" >&2 \
            || fail "could not create .venv (on Debian or Ubuntu: apt install python3-venv)"
        "$venv/bin/python" -m pip install --quiet --disable-pip-version-check \
            -r "$here/requirements.txt" >&2 || fail "could not install requirements.txt"
        printf '%s\n' "$wanted" > "$venv/.ready"
    fi
    exec 9>&-
fi

PYTHONPATH="$here" exec "$venv/bin/python" "$@"
