"""Black and white, old tape, mute and volume for a part of the time."""
import subprocess
import tempfile
import unittest
from array import array
from pathlib import Path

from advanced.evaluate import evaluate
from advanced.graph import build
from advanced.reader import LangError, read
from advanced.video import Range, Source
from tests.test_clj_finish import make_track
from tests.test_stage import make_clip

REC = '(def rec (video "rec.mkv"))\n'
RATE = 48000
MOMENT = RATE // 1000  # one millisecond


class Times(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.folder = Path(tmp.name)
        # Moving colors, and in the sound a loud moment just before 00:02.
        subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4",
             "-f", "lavfi", "-i", "aevalsrc=(0.3+0.6*between(t\\,1.9\\,2))*sin(2*PI*440*t)"
             "|0.2*sin(2*PI*300*t):d=4:s=48000",
             "-c:v", "ffv1", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le",
             str(cls.folder / "rec.mkv")], check=True)
        make_clip(cls.folder / "silent.mkv", audio=False)
        make_track(cls.folder / "track.wav", 4)

    def evaluate(self, script):
        return evaluate(read(REC + script), self.folder)

    def made(self, video, wanted, last, *args):
        """What the script gives, before it is stored with losses."""
        inputs, graph, picture, sound = build(video)
        labels = {"v": picture, "a": sound}
        other = "a" if wanted == "v" else "v"
        if labels[other]:
            graph += f";[{labels[other]}]{'a' * (other == 'a')}nullsink"
        graph += f";[{labels[wanted]}]{last}[made]"
        return subprocess.run(
            ["ffmpeg", "-v", "error", *inputs, "-filter_complex", graph,
             "-map", "[made]", *args, "-"], check=True, capture_output=True).stdout

    def pictures(self, script):
        raw = self.made(self.evaluate(script), "v", "format=yuv420p", "-f", "rawvideo")
        size = 320 * 180 * 3 // 2
        return [raw[i:i + size] for i in range(0, len(raw), size)]

    def sound(self, script):
        """The left side, at 48 kHz."""
        return array("f", self.made(
            self.evaluate(script), "a",
            f"aresample={RATE},pan=mono|c0=FL,aformat=flt", "-f", "f32le"))

    def assert_changed(self, before, after, start, end):
        """The samples between these two differ, and none that is a millisecond away."""
        self.assertEqual(len(before), len(after))
        changed = [i for i, (one, other) in enumerate(zip(before, after))
                   if abs(one - other) > 1e-4]
        self.assertAlmostEqual(changed[0], start, delta=MOMENT)
        self.assertAlmostEqual(changed[-1], end, delta=MOMENT)

    def test_picture_changes_in_the_frames_of_a_zoom(self):
        places = (("(cut [00:01 00:03])", "[00:01.51 00:02.33]", ""),
                  ("(cut [00:01 00:03])", "[00:01 00:01.2]", ""),
                  ("(cut [00:01 00:03]) (slow 0.5 [00:01.2 00:02])", "[00:01.7 00:02.2]", ""),
                  ("(cut [00:01 00:03])", "[00:01.5 00:02]", "(cut [00:01.7 00:02.5])"),
                  ("(cut [00:01 00:03])", "[00:01.5 00:02]", "(cut [00:02 00:02.5])"))
        for before, time, after in places:
            plain, zoomed, *others = (
                self.pictures(f"(-> rec {before} {step} {after})")
                for step in ("", f"(zoom 2 {time})", f"(black-and-white {time})",
                             f"(vhs {time})", f"(vhs 0.8 {time})"))
            wanted = [one != other for one, other in zip(plain, zoomed)]
            for i, changed in enumerate(others):
                with self.subTest(before=before, time=time, after=after, step=i):
                    self.assertEqual(len(changed), len(plain))
                    self.assertEqual([one != other for one, other in zip(plain, changed)],
                                     wanted)

    def test_mute_and_volume_are_exact(self):
        for before, start, end in (("(cut [00:01 00:03])", 0.5, 1.123),
                                   ("(cut [00:01 00:03]) (slow 0.5)", 1, 2.246)):
            plain = self.sound(f"(-> rec {before})")
            for step in ("mute", "volume 0", "volume 0.5", "volume 2", "volume 10"):
                with self.subTest(step, before=before):
                    changed = self.sound(f"(-> rec {before} ({step} [00:01.5 00:02.123]))")
                    first, last = round(start * RATE), round(end * RATE)
                    self.assert_changed(plain, changed, first, last)
                    inside = changed[first:last]
                    if step in ("mute", "volume 0"):
                        self.assertLess(max(map(abs, inside)), 1e-4)
                    self.assertLess(max(map(abs, changed)), 0.97)

    def test_no_click_where_the_sound_is_steady(self):
        """It reaches the new loudness over a millisecond, not from one sample to the next."""
        def steepest(sound):
            return max(abs(one - other) for one, other in zip(sound, sound[1:]))
        # 00:01.501 is near the top of a wave.
        cut = "(-> rec (cut [00:01 00:01.8])"
        plain, loud = self.sound(f"{cut})"), self.sound(f"{cut} (volume 2))")
        for step, usual in (("(mute [00:01.501 00:01.6])", plain),
                            ("(volume 2 [00:01.501 00:01.6])", loud)):
            with self.subTest(step):
                self.assertLess(steepest(self.sound(f"{cut} {step})")), 1.5 * steepest(usual))

    def test_volumes_in_a_row_hardly_overlap(self):
        cut = "(-> rec (cut [00:01 00:01.8])"
        for amount, most in ((0, 0.0001), (0.5, 0.18), (2, 0.7), (3, 0.96)):
            with self.subTest(amount):
                sound = self.sound(f"{cut} (volume {amount} [00:01.2 00:01.501])"
                                   f" (volume {amount} [00:01.501 00:01.7]))")
                near = sound[round(0.49 * RATE):round(0.51 * RATE)]
                self.assertLess(max(map(abs, near)), most)

    def test_nothing_is_heard_at_the_edges_of_a_muted_time(self):
        for step, times in (("(mute [00:01 00:01.5])", slice(None, 24000)),
                            ("(mute [00:01.5 00:02])", slice(24000, None)),
                            ("(mute [00:01 00:02])", slice(None)),
                            ("(mute [00:01 00:01.4]) (mute [00:01.4 00:02])", slice(None)),
                            ("(volume 0 [00:01 00:02])", slice(None))):
            with self.subTest(step):
                sound = self.sound(f"(-> rec (cut [00:01 00:02]) {step})")
                self.assertEqual(len(sound), RATE)
                self.assertLess(max(map(abs, sound[times])), 1e-4)

    def test_cutting_later_keeps_the_time_and_reads_only_what_is_needed(self):
        for step in ("mute", "volume 2", "black-and-white", "vhs"):
            with self.subTest(step):
                video = self.evaluate(f"(-> rec ({step} [00:01 00:02]) (cut [00:01.5 00:03]))")
                self.assertEqual(video.made_by.when, Range(1.5, 2))
                self.assertEqual(video.made_by.video.made_by,
                                 Source(self.folder / "rec.mkv", 1.5, 1.5))
                video = self.evaluate(f"(-> rec ({step} [00:01 00:02]) (cut [00:02 00:03]))")
                self.assertIsInstance(video.made_by, Source)
        plain = self.sound("(-> rec (cut [00:01.5 00:03]))")
        for step in ("mute", "volume 2"):
            with self.subTest(step):
                changed = self.sound(f"(-> rec ({step} [00:01 00:02]) (cut [00:01.5 00:03]))")
                self.assert_changed(plain, changed, 0, RATE // 2)

    def test_mute_and_music(self):
        cut, mute = "(-> rec (cut [00:01 00:03])", "(mute [00:01.5 00:02])"
        music = '(music "track.wav")'
        quiet = slice(24000, 48000)
        after = self.sound(f"{cut} {mute} {music})")
        only = self.sound(f"{cut} mute {music})")
        self.assertGreater(max(only), 0.05)
        for one, other in zip(after[quiet], only[quiet]):
            self.assertAlmostEqual(one, other, delta=1e-4)
        before = self.sound(f"{cut} {music} {mute})")
        self.assertLess(max(map(abs, before[quiet])), 1e-4)
        self.assertGreater(max(before[:24000]), 0.05)

    def test_sound_or_none(self):
        self.assertTrue(self.evaluate("(mute rec [00:01 00:02])").has_audio)
        self.assertFalse(self.evaluate("(mute rec)").has_audio)
        silent = '(-> (video "silent.mkv")'
        self.assertEqual(self.evaluate(f"{silent} (mute [00:01 00:02]))"),
                         self.evaluate(f"{silent})"))
        self.assertIsNone(build(self.evaluate(f"{silent} (volume 2 [00:01 00:02]))"))[3])

    def test_mistakes(self):
        for script, message, column in (
                ("(black-and-white rec [00:07 00:08])", "00:07-00:08.*00:00-00:04", 22),
                ("(black-and-white rec 2)", "a number, not a range", 22),
                ("(vhs rec 0.5 [00:07 00:08])", "00:07-00:08.*00:00-00:04", 14),
                ("(vhs rec [00:01 00:02] 2)", "between 0 and 1", 24),
                ("(vhs rec 1 1)", "already a number", 12),
                ("(mute rec [00:07 00:08])", "00:07-00:08.*00:00-00:04", 11),
                ("(mute rec [00:02 00:01])", "after the start", 11),
                ("(volume rec 2 [00:07 00:08])", "00:07-00:08.*00:00-00:04", 15),
                ("(volume rec [00:01 00:02])", "a range, not a number", 13)):
            with self.subTest(script):
                with self.assertRaisesRegex(LangError, message) as caught:
                    self.evaluate(script)
                self.assertEqual(caught.exception.pos, (2, column))


if __name__ == "__main__":
    unittest.main()
