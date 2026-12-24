"""Picks the language from the script's extension: .txt is simple, .clj advanced."""
import sys
from pathlib import Path

USAGE = """usage:
  ./make-video.sh recording.mkv clip.txt [final.mp4]    simple
  ./make-video.sh goal.clj [final.mp4]                  advanced"""


def is_script(name, extension):
    return Path(name).suffix.lower() == extension


def main(args):
    if args and args[0] in ("-h", "--help"):
        print(USAGE)
    elif args and is_script(args[0], ".clj") and len(args) <= 2:
        from advanced.make import main as advanced
        from pipeline.timeline import ScriptError
        try:
            advanced(args)
        except ScriptError as error:
            sys.exit(f"error: {error}")
    elif len(args) in (2, 3) and is_script(args[1], ".txt"):
        from pipeline.make import main as simple
        simple()
    elif len(args) > 1 and is_script(args[1], ".clj"):
        sys.exit("error: a .clj script names its own recordings, so leave out "
                 f"{args[0]}\n{USAGE}")
    else:
        sys.exit(f"error: expected a .txt or .clj script\n{USAGE}")


if __name__ == "__main__":
    main(sys.argv[1:])
