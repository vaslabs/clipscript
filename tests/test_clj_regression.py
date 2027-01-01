"""What .clj scripts do, seen only through the commands people run.

These pin the behaviour of the language, so that its insides can be rewritten.
Nothing here may import from advanced/.
"""
import os
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from tests.test_stage import ROOT, dominant, frames, make_clip

REC = '(def rec (video "rec.mkv"))\n'

# Each script, and what follows "error: goal.clj:". A message that ends in "the steps
# are " goes on with their names, which depend on the extensions.
MISTAKES = (
    ('',
     '1:1: this script makes no video; end it with an expression such as (cut rec [01:10 0'
     '1:25])'),
    (REC,
     '1:1: this script makes no video; end it with an expression such as (cut rec [01:10 0'
     '1:25])'),
    (REC + 'rec rec',
     '2:5: a script makes one video, in its last expression; give the ones before it a nam'
     'e with def'),
    (REC + 'rec (def a 1)',
     '2:5: a script makes one video, in its last expression; give the ones before it a nam'
     'e with def'),
    ('(-> rec', '1:1: this ( is never closed'),
    ('(cut rec [00:01 00:02)', '1:22: expected ] to close the [ at 1:10, but found )'),
    ('rec)', '1:4: this ) has no matching ('),
    ('(text rec "a', '1:11: this text is never closed'),
    ('(cut {a})', "1:6: can't read {a}"),
    ('(cut rec [00:01-00:02])', '1:11: write a range with a space: [00:01 00:02]'),
    ('(cut rec [00:61 00:62])', '1:11: minutes and seconds must be below 60'),
    ('(def a)', '1:1: def is used like (def name value)'),
    ('(def 1 2)', '1:6: expected a name here'),
    ('(def -> 2)', '1:6: expected a name here'),
    ('(def cut 1)', '1:6: the name cut is already used'),
    (REC + '(def rec 1)', '2:6: the name rec is already used'),
    ('(defn f v v)', '1:1: defn is used like (defn name [video words] (step ...))'),
    ('(defn f [1] 1)', '1:10: expected a name here'),
    ('(defn f [v v] v)', '1:12: the name v is already used'),
    ('(defn f [f] f)', '1:10: the name f is already used'),
    ('(defn cut [v] v)', '1:7: the name cut is already used'),
    ('''(defn f [v] v)
(def f 1)''',
     '2:6: the name f is already used'),
    (REC + '(join (def a 1))', '2:8: def only works at the top level of a script'),
    (REC + '(-> rec (def a 1))', '2:10: def only works at the top level of a script'),
    (REC + '(-> rec def)', '2:9: def only works at the top level of a script'),
    ('()', '1:1: these brackets are empty'),
    (REC + '(-> rec ())', '2:9: these brackets are empty'),
    ('(->)', '1:1: -> is used like (-> video (step ...) (step ...))'),
    (REC + '(1 rec)', '2:2: expected the name of a step after ('),
    (REC + '(-> rec 1)',
     '2:9: -> can only pass a video through steps, such as (cut [01:10 01:25])'),
    (REC + '(-> rec [00:01 00:02])',
     '2:9: -> can only pass a video through steps, such as (cut [01:10 01:25])'),
    (REC + '(-> rec (1))', '2:10: expected the name of a step after ('),
    (REC + '(join ->)', '2:7: -> is a step, not a value; use it like (-> ...)'),
    (REC + '(join def)', '2:7: def is a step, not a value; use it like (def ...)'),
    ('(cut reck [00:01 00:02])', '1:6: unknown name reck'),
    (REC + '(cut reck [00:01 00:02])', '2:6: unknown name reck, did you mean rec?'),
    (REC + '(cut rec [00:01 en])', '2:17: unknown name en'),
    (REC + '(rec)', "2:2: rec is not a step, so it can't come right after ("),
    (REC + '(-> rec rec)', "2:9: rec is not a step, so it can't come right after ("),
    (REC + '(-> rec (rec))', "2:10: rec is not a step, so it can't come right after ("),
    ('(def a cut)', '1:8: cut is a step, not a value; use it like (cut ...)'),
    (REC + '''(defn f [v] v)
(join f)''',
     '3:7: f is a step, not a value; use it like (f ...)'),
    (REC + '''(defn f [v] (v v))
rec''',
     "2:14: v is not a step, so it can't come right after ("),
    (REC + '''(defn f [v] (f v))
rec''',
     '2:14: unknown step f; the steps are '),
    (REC + '''(defn f [v] (cut w [00:01 00:02]))
rec''',
     '2:18: unknown name w'),
    (REC + '(-> rec (cutt [00:01 00:02]))',
     '2:10: unknown step cutt, did you mean cut?; the steps are '),
    (REC + '(-> rec vertcal)',
     '2:9: unknown step vertcal, did you mean vertical?; the steps are '),
    # With several mistakes in a ->, the first one is reported.
    (REC + '(-> rec (blurr) (texxt "x"))', '2:10: unknown step blurr; the steps are '),
    (REC + '(-> recc (cutt [00:01 00:02]))', '2:5: unknown name recc, did you mean rec?'),
    ('1', '1:1: the last expression must make a video, but this is a number, not a video'),
    ('"a"', '1:1: the last expression must make a video, but this is text, not a video'),
    (':top',
     '1:1: the last expression must make a video, but this is an option, not a video'),
    ('00:01',
     '1:1: the last expression must make a video, but this is a time, not a video'),
    ('1s', '1:1: the last expression must make a video, but this is a length, not a video'),
    ('[00:01 00:02]',
     '1:1: the last expression must make a video, but this is a range, not a video'),
    (REC + '''(def a 1s)
a''',
     '3:1: the last expression must make a video, but this is a length, not a video'),
    (REC + '(cut rec)',
     '2:1: cut takes 2 arguments counting the video, but got 1; cut is used like (cut vide'
     'o [01:10 01:25])'),
    (REC + '(-> rec cut)',
     '2:9: cut takes 2 arguments counting the video, but got 1; cut is used like (cut vide'
     'o [01:10 01:25])'),
    (REC + '(-> rec (cut 00:01 00:02))',
     '2:9: cut takes 2 arguments counting the video, but got 3; cut is used like (cut vide'
     'o [01:10 01:25])'),
    (REC + '(-> rec (cut 00:01))',
     '2:14: this is a time, not a range; cut is used like (cut video [01:10 01:25])'),
    (REC + '(cut 1 [00:01 00:02])',
     '2:6: this is a number, not a video; cut is used like (cut video [01:10 01:25])'),
    (REC + '(-> 1 (cut [00:01 00:02]))',
     '2:5: this is a number, not a video; cut is used like (cut video [01:10 01:25])'),
    (REC + '(slow rec "a")',
     '2:11: this is text, not a number; slow is used like (slow video 0.5 [01:10 01:12]), '
     'where the time may be left out'),
    (REC + '(join)',
     '2:1: join needs at least one video; join is used like (join video1 video2 ...)'),
    (REC + '(-> rec (join 1))',
     '2:15: this is a number, not a video; join is used like (join video1 video2 ...)'),
    (REC + '(zoom rec 2 :centre)',
     '2:13: unknown position :centre, did you mean :center?; the positions are :bottom, :t'
     'op, :center, :left, :right, :top-left, :top-right, :bottom-left, :bottom-right'),
    (REC + '(-> rec (zoom 2 :top :left))',
     '2:22: there is already an option; zoom is used like (zoom video 2 :center [01:10 01:'
     '12]), where the position and the time may be left out'),
    (REC + '(-> rec (text "a" :pop :none))', '2:24: the animation is given twice'),
    (REC + '(text rec)',
     '2:1: text needs a video and some words; text is used like (text video "words" [01:10'
     ' 01:15] :bottom :pop :big "#ffd400"), where only the words are required'),
    (REC + '(cut rec [00:02])', '2:10: a range is two times, such as [01:10 01:25]'),
    (REC + '(cut rec [1 2])', '2:10: a range is two times, such as [01:10 01:25]'),
    (REC + '(cut rec [00:02 00:01])', '2:10: the end must be after the start'),
    (REC + '(cut rec [])', '2:10: a range is two times, such as [01:10 01:25]'),
    (REC + '(cut rec [00:01 00:09])',
     '2:10: this range is 00:01-00:09, but the video here is 00:00-00:06'),
    (REC + '''(-> rec (cut [00:01 00:03])
    (cut [00:02 00:04.5]))''',
     '3:10: this range is 00:02-00:04.5, but the video here is 00:01-00:03'),
    (REC + '''(defn f [v w] v)
(-> rec f)''',
     '3:9: f takes 2 arguments (v w), but got 1'),
    (REC + '''(defn f [v]
  (cut v [00:01 00:09]))
(defn g [v] (-> v f vertical))
(-> rec
  (g))''',
     '3:10: this range is 00:01-00:09, but the video here is 00:00-00:06 (in f, used at 4:'
     '19, in g, used at 6:3)'),
    ('(video "nope.mkv")', '1:8: video not found: nope.mkv'),
    ('(video 1)',
     '1:8: this is a number, not text; video is used like (video "recording.mkv")'),
    (REC + '(shake rec [00:01 00:02] 5)',
     '2:26: the strength must be between 0.005 and 0.1'),
    (REC + '''(defn f [v] (shake v [00:05 00:07]))
(f rec)''',
     '2:22: this range is 00:05-00:07, but the video here is 00:00-00:06 (in f, used at 3:'
     '1)'),
    (REC + '(-> rec (->))', '2:9: -> is used like (-> video (step ...) (step ...))'),
)

# Each script, and what follows "goal.clj is fine: ".
WORKING = (
    (REC + 'rec', '320x180, 30 fps, 00:06, with sound'),
    (REC + '(cut rec [00:01 00:03])', '320x180, 30 fps, 00:02, with sound'),
    (REC + '(-> rec)', '320x180, 30 fps, 00:06, with sound'),
    (REC + '(-> rec ->)', '320x180, 30 fps, 00:06, with sound'),
    (REC + '(-> rec (-> (cut [00:01 00:03]) (slow 0.5)))',
     '320x180, 30 fps, 00:04, with sound'),
    (REC + '(-> (-> rec vertical) (cut [00:01, 00:02]))',
     '1080x1920, 30 fps, 00:01, with sound'),
    (REC + '''(def from 00:01)
(def best [from 00:03])
(defn part [v start end] (cut v [start end]))
(-> (join (cut rec best) (part rec 00:04 00:04.5)) (slow 0.5) (vertical :blur))''',
     '1080x1920, 30 fps, 00:05, with sound'),
    (REC + '''(defn same [] rec)
(join (same) (mute (same)))''',
     '320x180, 30 fps, 00:12.01, with sound'),
    (REC + '''(defn big [v size] (crop v 0 0 size 0.5))
(big rec 0.5) ; why''',
     '160x90, 30 fps, 00:06, with sound'),
    (REC + '(-> rec mute (fade-out 1s))', '320x180, 30 fps, 00:06, no sound'),
    (REC + '''(def size :big) (def words "a \\"b\\" \\\\") (def c "#fd0")
(text rec words size c [00:01 00:02] :top-left)''',
     '320x180, 30 fps, 00:06, with sound'),
    (REC + '(-> rec (shake [00:01 00:02] 0.05) (volume 2) black-and-white)',
     '320x180, 30 fps, 00:06, with sound'),
    ('''(def a 2)
(def b a)
(zoom (video "rec.mkv") b)''',
     '320x180, 30 fps, 00:06, with sound'),
)

# The same clip, with every way to name and reuse things, and without any of them.
WITH_NAMES = REC + """
(def moment [00:01 00:03])
(defn replay [v when speed]
  (-> v (cut when) (slow speed)))
(defn finish [v words]
  (-> v (text words :top :none) (zoom 1.5 :left)))

(-> (join (replay rec moment 0.5)
          (-> rec (cut [00:04.5 00:05])))
    (finish "Again")
    (-> (mute) (cut [00:01 00:04.5])))
"""
WITHOUT_NAMES = """
(cut (mute (zoom (text
    (join (slow (cut (video "rec.mkv") [00:01 00:03]) 0.5)
          (cut (video "rec.mkv") [00:04.5 00:05]))
  "Again" :top :none) 1.5 :left)) [00:01 00:04.5])
"""


class Regression(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.dir = Path(cls.tmp.name)
        make_clip(cls.dir / "rec.mkv")

    def run_tool(self, tool, script, *args):
        """Each run gets its own folder, so several can go at once."""
        with tempfile.TemporaryDirectory(dir=self.dir) as folder:
            (Path(folder) / "rec.mkv").symlink_to(self.dir / "rec.mkv")
            (Path(folder) / "goal.clj").write_text(script, encoding="utf-8")
            return subprocess.run([ROOT / tool, "goal.clj", *args], cwd=folder,
                                  capture_output=True, text=True, timeout=60)

    def check_all(self, scripts):
        with ThreadPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
            return pool.map(lambda script: self.run_tool("check.sh", script), scripts)

    def test_mistakes(self):
        results = self.check_all(script for script, _ in MISTAKES)
        for (script, message), result in zip(MISTAKES, results, strict=True):
            with self.subTest(script):
                wanted = f"error: goal.clj:{message}"
                got = result.stderr.removesuffix("\n")
                if message.endswith("the steps are "):
                    self.assertIn(", cut, ", got)
                    got = got[:len(wanted)]
                self.assertEqual((got, result.stdout, result.returncode), (wanted, "", 1))

    def test_what_scripts_make(self):
        results = self.check_all(script for script, _ in WORKING)
        for (script, facts), result in zip(WORKING, results, strict=True):
            with self.subTest(script):
                self.assertEqual((result.stdout, result.stderr),
                                 (f"goal.clj is fine: {facts}\n", ""))

    def test_ways_to_write_the_same_video(self):
        videos = []
        for i, script in enumerate((WITH_NAMES, WITHOUT_NAMES)):
            output = self.dir / f"{i}.mp4"
            result = self.run_tool("make-video.sh", script, str(output))
            self.assertEqual(result.returncode, 0, result.stderr)
            videos.append(subprocess.run(
                ["ffmpeg", "-v", "error", "-i", str(output), "-f", "framemd5", "-"],
                check=True, capture_output=True).stdout)
        self.assertEqual(videos[0], videos[1])
        # Red from 1 to 2 and green from 2 to 3, both at half speed, without the first
        # second; then half a second of blue.
        # ffmpeg 7 loses the last frame when a joined video with text is cut.
        self.assertRegex("".join(map(dominant, frames(self.dir / "0.mp4"))),
                         "^r{30}g{60}b{14,15}$")


if __name__ == "__main__":
    unittest.main()
