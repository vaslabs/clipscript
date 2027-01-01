import cmath
import re
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from advanced.evaluate import evaluate
from advanced.reader import LangError, read
from pipeline.media import probe
from tests.font_files import GOOD
from tests.test_stage import ROOT, frames, make_clip

REC = '(def rec (video "rec.mkv"))\n'
GAME, TRACK = 440, 1000  # Hz


def make_track(path, seconds):
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                    f"sine={TRACK}:d={seconds}", str(path)], check=True)


def loudness(path, frequency, start, length=0.2, rate=8000):
    """How strong one tone is during part of a video's sound."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-af",
         f"atrim=start={start}:duration={length}", "-ac", "1", "-ar", str(rate),
         "-f", "s16le", "-"], check=True, capture_output=True).stdout
    samples = struct.unpack(f"<{len(raw) // 2}h", raw)
    turn = -2j * cmath.pi * frequency / rate
    return 2 * abs(sum(s * cmath.exp(turn * i) for i, s in enumerate(samples))
                   ) / len(samples)


class FinishSteps(unittest.TestCase):
    def test_mistakes(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            make_clip(folder / "rec.mkv", audio=False)
            make_track(folder / "track.wav", 1)
            for script, message, column in (
                    ('(music rec "nope.mp3")', "music not found.*nope.mp3", 12),
                    ('(music rec "rec.mkv")', "no sound", 12),
                    ('(music rec "track.wav" 1.5)', "between 0 and 1", 24),
                    ('(music rec)', "used like", 1),
                    ("(fade-out rec 7s)", "7s.*only 00:06", 15),
                    ("(fade-out rec 0s)", "longer than 0s", 15),
                    ("(fade-out rec 1)", "a number, not a length.*1s", 15)):
                with self.subTest(script):
                    with self.assertRaisesRegex(LangError, message) as caught:
                        evaluate(read(REC + script), folder)
                    self.assertEqual(caught.exception.pos, (2, column))


class FinishVideo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.final = self.dir / "final.mp4"

    def make(self, script, *output):
        (self.dir / "goal.clj").write_text(REC + script)
        return subprocess.run([ROOT / "make-video.sh", "goal.clj", *output], cwd=self.dir,
                              capture_output=True, text=True, timeout=60)

    def made(self, script):
        result = self.make(script)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_music_goes_under_the_game_sound(self):
        make_clip(self.dir / "rec.mkv")
        make_track(self.dir / "track.wav", 1)
        self.made("(cut rec [00:00 00:02])")
        game = loudness(self.final, GAME, 0.4)
        levels = {}
        for volume in ("", "0.25", "1"):
            self.made(f'(-> rec (cut [00:00 00:02]) (music "track.wav" {volume}))')
            levels[volume] = loudness(self.final, TRACK, 0.4)
            self.assertAlmostEqual(loudness(self.final, GAME, 0.4) / game, 1, delta=0.1)
        self.assertAlmostEqual(levels["1"] / levels[""], 2, delta=0.2)
        self.assertAlmostEqual(levels[""] / levels["0.25"], 2, delta=0.2)
        # The track is over after a second; the game goes on, at the same level.
        self.assertLess(loudness(self.final, TRACK, 1.5), levels["0.25"] / 20)
        self.assertAlmostEqual(loudness(self.final, GAME, 1.5) / game, 1, delta=0.1)
        self.assertAlmostEqual(probe(self.final).duration, 2, delta=0.05)

    def test_stereo_music_keeps_its_sides(self):
        make_clip(self.dir / "rec.mkv")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                        "aevalsrc=0.2*sin(2*PI*700*t)|0.2*sin(2*PI*1500*t):d=2:c=stereo",
                        str(self.dir / "track.wav")], check=True)
        self.made('(-> rec (cut [00:00 00:02]) (music "track.wav" 1))')
        for channel, here, there in ((0, 700, 1500), (1, 1500, 700)):
            side = self.dir / f"side{channel}.wav"
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(self.final), "-vn", "-af",
                            f"pan=mono|c0=c{channel}", str(side)], check=True)
            self.assertGreater(loudness(side, here, 0.5),
                               20 * loudness(side, there, 0.5))
            self.assertGreater(loudness(side, GAME, 0.5), 1000)

    def test_music_longer_than_a_silent_joined_video(self):
        make_clip(self.dir / "rec.mkv", audio=False)
        make_track(self.dir / "track.wav", 9)
        self.made('(-> (join (cut rec [00:00 00:01]) (cut rec [00:04 00:05]))\n'
                  '    (music "track.wav"))')
        self.assertGreater(loudness(self.final, TRACK, 1.5), 500)
        self.assertAlmostEqual(probe(self.final).duration, 2, delta=0.05)
        self.assertEqual(len(frames(self.final)), 60)

    def test_mute_replaces_the_game_sound_with_music(self):
        make_clip(self.dir / "rec.mkv")
        make_track(self.dir / "track.wav", 9)
        self.made('(-> (join rec rec) (cut [00:00 00:02]) mute (music "track.wav" 1))')
        self.assertGreater(loudness(self.final, TRACK, 1), 1000)
        self.assertLess(loudness(self.final, GAME, 1), 20)

    def test_mute_only_one_part(self):
        make_clip(self.dir / "rec.mkv")
        self.made("(join (-> rec (cut [00:00 00:01]) (slow 0.5) mute)\n"
                  "      (cut rec [00:04 00:05]))")
        self.assertLess(loudness(self.final, GAME, 1), 20)
        self.assertGreater(loudness(self.final, GAME, 2.5), 1000)
        self.assertEqual(len(frames(self.final)), 90)

    def test_mute_order_and_silent_results(self):
        make_clip(self.dir / "rec.mkv")
        make_track(self.dir / "track.wav", 9)
        for script in ('(-> rec (cut [00:00 00:01]) (music "track.wav") mute)',
                       "(-> rec mute mute (cut [00:00 00:01]) fade-out)"):
            with self.subTest(script):
                self.made(script)
                self.assertFalse(probe(self.final).has_audio)
                self.assertEqual(len(frames(self.final)), 30)

    def test_fade_out_ends_in_black_and_silence(self):
        make_clip(self.dir / "rec.mkv")
        make_track(self.dir / "track.wav", 9)
        self.made('(-> rec (cut [00:00 00:02]) (music "track.wav") (fade-out 0.5s))')
        red = [p[0] for p in frames(self.final)]
        self.assertEqual(len(red), 60)
        self.assertGreater(min(red[:45]), 250)
        self.assertTrue(100 < red[52] < 160, red[52])
        self.assertLess(red[59], 3)
        for tone in (GAME, TRACK):
            before = loudness(self.final, tone, 1.2)
            self.assertAlmostEqual(before / loudness(self.final, tone, 0.4), 1, delta=0.1)
            self.assertLess(loudness(self.final, tone, 1.95, 0.05), before * 0.15)

    def test_fade_out_defaults_to_one_second_and_comes_after_slow(self):
        make_clip(self.dir / "rec.mkv", audio=False)
        self.made("(-> rec (cut [00:00 00:01]) (slow 0.5) fade-out)")
        red = [p[0] for p in frames(self.final)]
        self.assertGreater(red[29], 250)
        self.assertLess(red[40], 200)
        self.assertLess(red[59], 3)

    def test_music_file_is_never_overwritten(self):
        make_clip(self.dir / "rec.mkv")
        make_clip(self.dir / "song.mkv")
        result = self.make('(music rec "song.mkv")', "song.mkv")
        self.assertEqual(result.returncode, 1)
        self.assertIn("overwrite", result.stderr)

    def test_font_file_is_never_overwritten(self):
        make_clip(self.dir / "rec.mkv")
        (self.dir / "font.ttf").write_bytes(GOOD.read_bytes())
        for script in ('(text rec "Hi" "font.ttf")', '(text rec "Hi" "./font.ttf")'):
            with self.subTest(script):
                result = self.make(script, "font.ttf")
                self.assertEqual(result.returncode, 1)
                self.assertEqual((self.dir / "font.ttf").read_bytes(), GOOD.read_bytes())


class Readme(unittest.TestCase):
    def test_every_example_works(self):
        text = (ROOT / "README.md").read_text(encoding="utf-8")
        examples = re.findall(r"^```clojure\n(.*?)^```", text, re.S | re.M)
        self.assertGreater(len(examples), 1)
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                            "color=red:s=320x180:r=10:d=300", "-f", "lavfi", "-i",
                            "sine=d=300", str(folder / "recording.mkv")], check=True)
            make_track(folder / "track.mkv", 5)
            (folder / "track.mkv").rename(folder / "track.mp3")
            Image.new("RGBA", (64, 32), "white").save(folder / "logo.png")
            for example in examples:
                with self.subTest(example):
                    (folder / "goal.clj").write_text(example)
                    result = subprocess.run(
                        [ROOT / "make-video.sh", "goal.clj"], cwd=folder,
                        capture_output=True, text=True, timeout=60)
                    self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
