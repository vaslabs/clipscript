import os
import re
import subprocess
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path

from pipeline.media import probe, usual_rate
from tests.test_stage import ROOT

# Every frame is plain grey, and brighter than the one before it by this much.
STEP = 3


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)


def shown(path):
    """Which frame of the recording each frame of a video shows."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-fps_mode", "passthrough", "-vf",
         "extractplanes=y,crop=iw/2:ih/2,scale=1:1:flags=area", "-f", "rawvideo", "-"],
        check=True, capture_output=True).stdout
    return [round((level - 20) / STEP) for level in raw]


def loudness(path, start, length):
    """The highest level of the left side, in dB."""
    said = subprocess.run(
        ["ffmpeg", "-v", "info", "-ss", str(start), "-t", str(length), "-i", str(path),
         "-af", "pan=mono|c0=c0,volumedetect", "-vn", "-f", "null", "-"],
        check=True, capture_output=True, text=True).stderr
    return float(re.search(r"max_volume: (\S+) dB", said)[1])


class OddRecordings(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.final = self.dir / "final.mp4"

    def record(self, name="rec.mp4", *how, rate=30, size="320x180", pixels="yuv420p"):
        """Writes 72 frames, with a tone. `how` are ffmpeg's options for the file."""
        ffmpeg("-f", "lavfi", "-i", f"nullsrc=s={size}:r={rate}:d={72 / rate},format={pixels},"
                                    f"geq=lum='N*{STEP}+20':cb=128:cr=128",
               "-f", "lavfi", "-i", f"sine=d={72 / rate}:r=48000",
               "-c:v", "libx264", "-crf", "4", *how, self.dir / name)
        return self.dir / name

    def leave_out(self, kept, name):
        # With AAC sound, some versions of ffmpeg start the picture of an .mkv a little late.
        sound = "pcm_s16le" if name.endswith(".mkv") else "copy"
        ffmpeg("-i", self.record("all.mp4"), "-vf", f"select='{kept}'", "-fps_mode", "vfr",
               "-c:v", "libx264", "-crf", "4", "-c:a", sound, self.dir / name)

    def make(self, script, name="clip.clj", *args):
        (self.dir / name).write_text(script)
        result = subprocess.run([ROOT / "make-video.sh", *args, name], cwd=self.dir,
                                capture_output=True, text=True, timeout=30)
        self.assertNotIn("Traceback", result.stderr)
        return result

    def made(self, script, *args):
        result = self.make(script, *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("warning", result.stderr)
        return shown(self.final)

    def test_upright_phone_videos(self):
        self.record("flat.mp4")
        for angle in (90, 270):
            with self.subTest(angle=angle):
                ffmpeg("-display_rotation", angle, "-i", self.dir / "flat.mp4", "-c", "copy",
                       self.dir / "rec.mp4")
                self.assertEqual((probe(self.dir / "rec.mp4").width), 180)
                for step in ("(zoom 2)", ""):
                    frames = self.made(f'(-> (video "rec.mp4") (cut [00:01 00:01.5]) {step})')
                    self.assertEqual(frames, list(range(30, 45)))
                    info = probe(self.final)
                    self.assertEqual((info.width, info.height), (180, 320))

    def test_upright_phone_video_keeps_its_shape_when_blurred(self):
        # A white square in the middle has to stay square.
        ffmpeg("-f", "lavfi", "-i", "color=black:s=320x180:r=30:d=0.5,"
               "drawbox=x=110:y=40:w=100:h=100:c=white:t=fill", "-c:v", "libx264",
               self.dir / "flat.mp4")
        ffmpeg("-display_rotation", 90, "-i", self.dir / "flat.mp4", "-c", "copy",
               self.dir / "rec.mp4")
        result = self.make('(vertical (video "rec.mp4") :blur)')
        self.assertEqual(result.returncode, 0, result.stderr)
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(self.final), "-frames:v", "1",
                              "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                             check=True, capture_output=True).stdout
        across = sum(level > 200 for level in raw[960 * 1080:961 * 1080])
        down = sum(level > 200 for level in raw[540::1080])
        self.assertAlmostEqual(across, 600, delta=8)
        self.assertAlmostEqual(down, 600, delta=8)

    def test_left_out_frames(self):
        """Phones and screen recorders leave some out; the one before is still showing."""
        kept = [n for n in range(72) if n % 7 == 0 or n % 3 == 0 or n > 60]
        expected = [max(k for k in kept if k <= n) for n in range(72)]
        for name in ("rec.mp4", "rec.mkv"):
            self.leave_out("not(mod(n,7))+not(mod(n,3))+gt(n,60)", name)
            with self.subTest(name=name):
                self.assertEqual(probe(self.dir / name).fps, 30)
                self.assertEqual(self.made(f'(cut (video "{name}") [00:00.5 00:01.8])'),
                                 expected[15:54])
                self.assertEqual(self.made("[00:00.5-00:01.8]\n[00:00-00:00.5]\n",
                                           "clip.txt", name), expected[15:54] + expected[:15])

    def test_cut_that_starts_while_the_picture_stands_still(self):
        for name in ("rec.mp4", "rec.mkv"):
            self.leave_out("lt(n,20)+gte(n,60)", name)
            for start, end in ((1, 2.2), (1, 1.5)):  # the second has no new picture at all
                expected = [19 if n < 60 else n for n in range(start * 30, round(end * 30))]
                with self.subTest(name=name, end=end):
                    self.assertEqual(
                        self.made(f'(cut (video "{name}") [00:0{start} 00:0{end}])'), expected)
                    self.assertEqual(
                        self.made(f"[00:0{start}-00:0{end}]\n", "clip.txt", name), expected)

    def test_sound_stays_with_a_picture_that_stands_still(self):
        ffmpeg("-i", self.record("all.mp4"), "-vf", "select='lt(n,20)+gte(n,60)'",
               "-fps_mode", "vfr", "-af", "volume=0:enable='lt(t,1.5)'", self.dir / "rec.mp4")
        self.made('(cut (video "rec.mp4") [00:01 00:02.2])')
        self.assertLess(loudness(self.final, 0, 0.45), -50)
        self.assertGreater(loudness(self.final, 0.55, 0.3), -25)

    def test_pixels_that_are_not_square(self):
        self.record("rec.mp4", "-vf", "setsar=4/3", size="240x180")
        for script in (('(cut (video "rec.mp4") [00:01 00:01.5])',),
                       ("[00:01-00:01.5]\n", "clip.txt", "rec.mp4")):
            self.assertEqual(self.made(*script), list(range(30, 45)))
            info = probe(self.final)
            self.assertEqual((info.width, info.height, info.adjust), (320, 180, ""))

    def test_odd_size(self):
        self.record("rec.mkv", "-c:v", "ffv1", size="321x181", pixels="yuv444p")
        for script in (('(cut (video "rec.mkv") [00:01 00:01.5])',),
                       ("[00:01-00:01.5]\n", "clip.txt", "rec.mkv")):
            self.assertEqual(self.made(*script), list(range(30, 45)))
            self.assertEqual((probe(self.final).width, probe(self.final).height), (320, 180))

    def test_browser_recording_without_a_length(self):
        live = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", self.record(), "-c:v", "libvpx", "-b:v", "4M",
             "-c:a", "libopus", "-live", "1", "-f", "webm", "pipe:1"],
            check=True, capture_output=True).stdout
        (self.dir / "rec.webm").write_bytes(live)
        self.assertAlmostEqual(probe(self.dir / "rec.webm").duration, 2.4, delta=0.03)
        self.assertEqual(self.made('(cut (video "rec.webm") [00:01 00:01.5])'),
                         list(range(30, 45)))

    def test_cuts_without_sound_in_them(self):
        self.record()
        ffmpeg("-i", self.dir / "rec.mp4", "-af", "atrim=end=1", "-c:v", "copy",
               self.dir / "early.mkv")
        ffmpeg("-i", self.dir / "rec.mp4", "-af", "atrim=end=0.9,asetpts=PTS+1.5/TB",
               "-c:v", "copy", self.dir / "late.mkv")
        self.assertGreater(loudness(self.dir / "late.mkv", 1.8, 0.5), -25)
        for name, silent, sounding in (("early.mkv", "00:01.5 00:02", "00:00.2 00:00.7"),
                                       ("late.mkv", "00:00.5 00:01", "00:01.8 00:02.3")):
            a = round(float(silent[3:8].strip()) * 30)
            b = round(float(sounding[3:8].strip()) * 30)
            with self.subTest(name=name):
                rec = f'(def rec (video "{name}"))'
                self.assertEqual(self.made(f"{rec} (cut rec [{silent}])"), list(range(a, a + 15)))
                self.assertTrue(probe(self.final).has_audio)
                expected = [*range(a, a + 15), *range(b, b + 15)]
                self.assertEqual(
                    self.made(f"{rec} (join (cut rec [{silent}]) (cut rec [{sounding}]))"), expected)
                self.assertLess(loudness(self.final, 0, 0.45), -50)
                self.assertGreater(loudness(self.final, 0.6, 0.3), -25)
                lines = "".join(f"[{part.replace(' ', '-')}]\n" for part in (silent, sounding))
                self.assertEqual(self.made(lines, "clip.txt", name), expected)
                self.assertGreater(loudness(self.final, 0.6, 0.3), -25)

    def test_joining_mono_and_stereo_keeps_both_as_loud(self):
        mono = self.record("mono.mp4")
        ffmpeg("-i", mono, "-af", "pan=stereo|c0=c0|c1=c0", "-c:v", "copy", self.dir / "stereo.mp4")
        level = loudness(mono, 0.5, 0.5)
        for first, second in (("mono", "stereo"), ("stereo", "mono")):
            with self.subTest(first=first):
                self.made(f'(join (cut (video "{first}.mp4") [00:00 00:01])'
                          f' (cut (video "{second}.mp4") [00:00 00:01]))')
                self.assertAlmostEqual(loudness(self.final, 0.3, 0.5), level, delta=0.5)
                self.assertAlmostEqual(loudness(self.final, 1.3, 0.5), level, delta=0.5)

    def test_parts_of_a_single_frame(self):
        self.record("rec.mkv", rate=60)
        cuts = ["00:00.116 00:00.133", "00:00.5 00:00.517", "00:00.8 00:00.817", "00:01 00:01.1"]
        expected = [7, 30, 48, *range(60, 66)]
        parts = " ".join(f"(cut rec [{cut}])" for cut in cuts)
        self.assertEqual(self.made(f'(def rec (video "rec.mkv")) (join {parts})'), expected)
        self.assertEqual(self.made("".join(f"[{cut.replace(' ', '-')}]\n" for cut in cuts),
                                   "clip.txt", "rec.mkv"), expected)
        # This one never ended.
        self.assertEqual(self.made(
            f'(def rec (video "rec.mkv")) (join (slow (cut rec [{cuts[0]}]) 0.5)'
            f' (cut rec [{cuts[3]}]))'), [7, 7, *range(60, 66)])

    def test_damaged_recording(self):
        for name in ("rec.mp4", "rec.mkv"):
            ffmpeg("-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=6", "-f", "lavfi", "-i",
                   "sine=d=6", "-c:v", "libx264", "-preset", "veryfast", self.dir / name)
            data = bytearray((self.dir / name).read_bytes())
            start, length = int(len(data) * 0.4), len(data) // 5
            data[start:start + length] = os.urandom(length)
            (self.dir / name).write_bytes(data)
            with self.subTest(name=name):
                for script in ((f'(video "{name}")',), ("[00:00-00:05.9]\n", "clip.txt", name)):
                    result = self.make(*script)
                    self.assertIn("a recording is damaged", result.stderr)
                    self.assertLess(len(result.stderr.splitlines()), 4)


class Rates(unittest.TestCase):
    def rate(self, times, average=0, guess=0):
        return usual_rate(times, Fraction(average), Fraction(guess))

    def test_regular_recordings_keep_their_own(self):
        for rate in (Fraction(60), Fraction(30000, 1001), Fraction(15), Fraction(144)):
            times = [round(float(n / rate), 3) for n in range(300)]
            self.assertEqual(self.rate(times, rate, rate), rate)

    def test_left_out_frames(self):
        for rate in (Fraction(24000, 1001), Fraction(25), Fraction(30000, 1001), Fraction(60)):
            times = [round(float(n / rate), 3) for n in range(500) if n % 7 and n % 11]
            self.assertEqual(self.rate(times, rate * Fraction(3, 4), 0), rate)

    def test_a_phone_that_is_never_quite_on_time(self):
        late = [0, .003, -.002, .004, .001, -.003, .002]
        times = [n / 30 + late[n % 7] for n in range(300) if n % 40]
        self.assertEqual(self.rate(times, "293/10", 90000), 30)

    def test_a_rate_that_keeps_changing(self):
        times, time = [], 0
        for n in range(300):
            times.append(time)
            time += 1 / (24 + 36 * (n % 100) / 100)
        self.assertEqual(self.rate(times, "414/10", 60), 60)


if __name__ == "__main__":
    unittest.main()
