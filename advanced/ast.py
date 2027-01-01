"""Prints the syntax tree of a .clj script as JSON."""
import sys
from dataclasses import replace
from pathlib import Path

from advanced.make import load
from advanced.portable import dumps
from pipeline.timeline import ScriptError


def main(args):
    if len(args) != 1 or not args[0].lower().endswith(".clj"):
        sys.exit("error: this reads .clj scripts\nusage: ./ast.sh goal.clj")
    try:
        name = Path(args[0]).name
        text = dumps(replace(load(args[0]), source=name if name.isprintable() else None))
    except ScriptError as error:
        sys.exit(f"error: {error}")
    except RecursionError:
        sys.exit(f"error: {args[0]}: the script is nested too deeply")
    sys.stdout.buffer.write(f"{text}\n".encode())


if __name__ == "__main__":
    main(sys.argv[1:])
