"""Prints, for each script, facts about the ffmpeg command that would make it."""
import json
import re
import sys

from advanced.make import prepare
from pipeline.caption import frame_at

facts = []
for path in sys.argv[1:]:
    video, args = prepare(path)
    graph = args[args.index("-filter_complex") + 1]
    facts.append({
        "size": [video.width, video.height],
        "frames": [int(count) for count in re.findall(r"clone:stop_duration=1,trim=end_frame=(\d+)",
                                                      graph)],
        "whole": frame_at(video.length, video.fps),
        "crops": sorted(set(re.findall(r"crop=(\d+:\d+:\d+:\d+)", graph))),
        "sound": args.count("-map") == 2,
    })
print(json.dumps(facts))
