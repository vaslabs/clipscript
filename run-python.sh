#!/usr/bin/env bash
# Used by the other scripts: runs Python inside the project's own .venv,
# creating or refreshing it when needed. Nothing is installed system-wide.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
venv="$here/.venv"

fail() { echo "error: $*" >&2; exit 1; }

command -v python3 >/dev/null || fail "Python 3 is not installed"
# Python would otherwise prefer files in the folder the user is in over our own.
export PYTHONSAFEPATH=1
python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' \
    || fail "Python 3.11 or newer is needed, but this is $(python3 --version)"
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null \
    || fail "ffmpeg is not installed"

# Changes when either the system's Python or the requirements change.
extensions="${INSTAGRAMMER_EXTENSIONS:-${XDG_CONFIG_HOME:-${HOME:-}/.config}/instagrammer/extensions}"
personal="$extensions/requirements.txt"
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

# Packages for someone's own extensions are added to the same .venv. If that fails,
# only the extensions that need them stop working.
if [ -f "$personal" ] && ! cmp -s "$personal" "$venv/.ready-personal"; then
    "$venv/bin/python" -m pip install --quiet --disable-pip-version-check \
        -r "$personal" >&2 \
        || echo "warning: could not install $personal; extensions that need it won't work" >&2
    cp "$personal" "$venv/.ready-personal"
fi

PYTHONPATH="$here" exec "$venv/bin/python" "$@"
