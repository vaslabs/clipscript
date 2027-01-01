"""Validates a .clj script, or its syntax tree as JSON, and says what it would make."""
import sys

from advanced.make import prepare
from pipeline.media import MediaInfo, describe
from pipeline.timeline import ScriptError


def main(args):
    if len(args) != 1 or not args[0].lower().endswith((".clj", ".json")):
        sys.exit("error: this checks .clj scripts\nusage: ./check.sh goal.clj")
    try:
        video, _ = prepare(args[0])
    except ScriptError as error:
        sys.exit(f"error: {error}")
    facts = describe(MediaInfo(video.length, video.width, video.height, video.fps,
                               video.has_audio))
    print(f"{args[0]} is fine: {facts}")


if __name__ == "__main__":
    main(sys.argv[1:])
