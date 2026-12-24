import math
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from advanced.evaluate import evaluate
from advanced.graph import filter_value
from advanced.reader import LangError, read
from advanced.video import Denoise, Source
from pipeline.media import probe
from tests.test_clj_finish import loudness
from tests.test_stage import ROOT, frames, make_clip

REC = '(def rec (video "rec.mkv"))\n'
RATE = 48000


def samples(path, start=0, length=60):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-af",
         f"atrim=start={start}:duration={length}", "-ac", "1", "-ar", str(RATE),
         "-f", "s16le", "-"], check=True, capture_output=True).stdout
    return struct.unpack(f"<{len(raw) // 2}h", raw)


def level(path, start, length):
    got = samples(path, start, length)
    return 20 * math.log10(math.sqrt(sum(s * s for s in got) / len(got)) / 32768 + 1e-9)


class DenoiseVideo(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.dir = Path(tmp.name)
        # Hiss at about -44 dB throughout, and a loud tone from 2 s on.
        subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=160x90:r=30:d=4",
             "-f", "lavfi", "-i", "anoisesrc=d=4:c=white:a=0.0173:s=1:r=48000",
             "-f", "lavfi", "-i", "aevalsrc='0.2*sin(2*PI*440*t)*gte(t,2)':d=4:s=48000",
             "-filter_complex", "[1][2]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo",
             "-c:a", "pcm_s16le", str(cls.dir / "rec.mkv")], check=True)

    def made(self, script):
        (self.dir / "goal.clj").write_text(REC + script)
        result = subprocess.run([ROOT / "make-video.sh", "goal.clj"], cwd=self.dir,
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.dir / "final.mp4"

    def test_hiss_goes_and_the_rest_stays_in_sync(self):
        plain = self.made("rec")
        hiss, tone = level(plain, 0.5, 1), loudness(plain, 440, 3)
        self.assertAlmostEqual(hiss, -44, delta=2)
        for mode, least in (("", 9), (":strong", 20)):
            with self.subTest(mode):
                final = self.made(f"(denoise rec {mode})")
                self.assertGreater(hiss - level(final, 0.5, 1), least)
                self.assertAlmostEqual(loudness(final, 440, 3) / tone, 1, delta=0.1)
                got = samples(final)
                start = next(i for i, s in enumerate(got) if abs(s) > 3000) / RATE
                self.assertAlmostEqual(start, 2, delta=0.006)
                self.assertAlmostEqual(len(got) / RATE, 4, delta=0.05)
                self.assertGreater(level(final, 3.95, 0.04), -30)  # the end isn't cut off
                self.assertEqual(len(frames(final)), 120)

    def test_voice_removes_what_is_not_a_voice(self):
        plain = self.made("rec")
        hiss, tone = level(plain, 0.5, 1), loudness(plain, 440, 3)
        final = self.made("(-> rec (denoise :voice))")
        self.assertGreater(hiss - level(final, 0.5, 1), 12)
        self.assertLess(loudness(final, 440, 3), tone / 2)

    def test_a_video_without_sound_is_left_alone(self):
        make_clip(self.dir / "silent.mkv", audio=False)
        final = self.made('(-> (video "silent.mkv") (cut [00:00 00:01]) denoise)')
        self.assertFalse(probe(final).has_audio)
        self.assertEqual(len(frames(final)), 30)

    def test_cutting_later_reads_only_what_is_needed(self):
        v = evaluate(read(REC + "(-> rec (denoise :strong) (cut [00:01 00:02]))"), self.dir)
        self.assertIsInstance(v.made_by, Denoise)
        self.assertEqual((v.made_by.mode, v.made_by.video.made_by),
                         ("strong", Source(self.dir / "rec.mkv", 1, 1)))

    def test_mistakes(self):
        for script, message, column in (
                ("(denoise rec :loud)", "unknown option :loud.*:strong, :voice", 14),
                ("(denoise rec 2)", "a number, not an option", 14)):
            with self.subTest(script):
                with self.assertRaisesRegex(LangError, message) as caught:
                    evaluate(read(REC + script), self.dir)
                self.assertEqual(caught.exception.pos, (2, column))

    def test_model_path_with_awkward_characters(self):
        folder = self.dir / "it's [a], b; c:d \\e"
        folder.mkdir()
        model = folder / "m.rnnn"
        model.write_bytes((ROOT / "assets/models/leavened-quisling.rnnn").read_bytes())
        result = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=d=0.1:r=48000",
             "-filter_complex", f"[0:a]arnndn=m={filter_value(model)}[a]", "-map", "[a]",
             "-f", "null", "-"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
