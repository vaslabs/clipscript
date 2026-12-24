import unittest

from PIL import Image, ImageChops

from pipeline.animate import State, state
from pipeline.caption import compose
from pipeline.render import layout
from pipeline.timeline import ANIMATIONS, Caption

W, H = 640, 360
MOVING = [name for name in ANIMATIONS if name != "none"]


def frame(animation, elapsed, position=("bottom", "center"), duration=3,
          text="Skill issue again"):
    caption = Caption(0, duration, 1, text, animation, *position)
    sprite = layout(caption, W, H)
    return compose([(sprite, state(animation, elapsed, duration, len(text)))],
                   (W, H))


def centre(image):
    left, top, right, bottom = image.getbbox()
    return (left + right) / 2, (top + bottom) / 2


def visible(image):
    return image.getchannel("A").getextrema()[1] > 0


class States(unittest.TestCase):
    def test_every_animation_comes_to_rest_then_leaves(self):
        for name in MOVING:
            for duration in (0.2, 1, 3, 10):
                with self.subTest(name, duration=duration):
                    self.assertNotEqual(state(name, 0, duration, 20), State())
                    self.assertEqual(state(name, duration * 0.7, duration, 20), State())
                    self.assertLess(state(name, duration * 0.99, duration, 20).alpha, 0.5)

    def test_none_never_changes(self):
        for elapsed in (0, 0.01, 1.5, 2.99):
            self.assertEqual(state("none", elapsed, 3, 20), State())

    def test_directions(self):
        early = {name: state(name, 0.1, 3, 20) for name in ANIMATIONS}
        self.assertGreater(early["slide-up"].dy, 0)
        self.assertLess(early["slide-down"].dy, 0)
        self.assertGreater(early["slide-left"].dx, 0)
        self.assertLess(early["slide-right"].dx, 0)
        self.assertLess(early["bounce"].dy, 0)

    def test_pop_overshoots_and_bounce_rebounds(self):
        times = [i / 100 for i in range(120)]
        self.assertGreater(max(state("pop", t, 3, 20).scale for t in times), 1.03)
        heights = [state("bounce", t, 3, 20).dy for t in times]
        landed = next(i for i, dy in enumerate(heights) if dy > -0.01)
        self.assertLess(min(heights[landed:]), -0.03)


class Frames(unittest.TestCase):
    def test_rests_exactly_where_unanimated_text_sits(self):
        for name in MOVING:
            for position in (("top", "left"), ("center", "center"), ("bottom", "right")):
                with self.subTest(name, position=position):
                    self.assertIsNone(ImageChops.difference(
                        frame(name, 2, position), frame("none", 2, position)).getbbox())

    def test_motion_can_leave_the_frame_on_any_side(self):
        for name in MOVING:
            for vertical in ("top", "center", "bottom"):
                for horizontal in ("left", "center", "right"):
                    for step in range(12):
                        image = frame(name, step / 10, (vertical, horizontal))
                        self.assertEqual(image.size, (W, H))

    def test_pop_grows_from_its_own_centre(self):
        early, rest = frame("pop", 0.08), frame("pop", 2)
        self.assertLess(early.getbbox()[2] - early.getbbox()[0],
                        rest.getbbox()[2] - rest.getbbox()[0])
        for a, b in zip(centre(early), centre(rest)):
            self.assertAlmostEqual(a, b, delta=3)

    def test_typewriter_reveals_without_shifting(self):
        half, rest = frame("typewriter", 0.4), frame("typewriter", 2)
        self.assertTrue(visible(half))
        self.assertAlmostEqual(half.getbbox()[0], rest.getbbox()[0], delta=1)
        self.assertLess(half.getbbox()[2], rest.getbbox()[2] - 20)

    def test_typewriter_goes_line_by_line(self):
        text = "They said football doesn't make sense on bar tables"
        part = frame("typewriter", 0.5, text=text)
        rest = frame("typewriter", 2.2, text=text)
        self.assertLess(part.getbbox()[3], rest.getbbox()[3] - 10)


if __name__ == "__main__":
    unittest.main()
