import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from tests.test_extensions import GOOD, GREEN
from tests.test_stage import ROOT


def git(*args, cwd):
    return subprocess.run(["git", "-c", "user.name=T", "-c", "user.email=t@example.org", *args],
                          cwd=cwd, check=True, capture_output=True, text=True).stdout


class Share(unittest.TestCase):
    """Shares into a small stand-in for the real repository."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        work = self.dir / "work"
        for folder in ("extensions", "tests"):
            (work / folder).mkdir(parents=True)
        (work / "extensions/old.py").write_text("")
        (work / "tests/test_all.py").write_text("")
        (work / "requirements.txt").write_text("pillow>=12,<13\n")
        (work / ".gitignore").write_text("*.mp4\n")
        (work / "test.sh").write_text("#!/usr/bin/env bash\n! grep -rq FAIL_TESTS extensions\n")
        (work / "test.sh").chmod(0o755)
        git("init", "-q", "-b", "main", cwd=work)
        git("add", ".", cwd=work)
        git("commit", "-q", "-m", "start", cwd=work)
        self.remote = self.dir / "remote.git"
        git("clone", "-q", "--bare", str(work), str(self.remote), cwd=self.dir)
        git("config", "receive.advertisePushOptions", "true", cwd=self.remote)
        hook = self.remote / "hooks/post-receive"
        hook.write_text('#!/bin/sh\ni=0; while [ $i -lt "$GIT_PUSH_OPTION_COUNT" ]; do '
                        'eval "echo \\"\\$GIT_PUSH_OPTION_$i\\""; i=$((i+1)); done\n')
        hook.chmod(0o755)
        self.personal = self.dir / "personal"
        (self.personal / "tint").mkdir(parents=True)
        (self.personal / "tint.py").write_text(
            GOOD % ('Used("Lib", "https://example.org/lib", "MIT")', GREEN))
        (self.personal / "tint/data.txt").write_text("data")
        (self.personal / "test_ext_tint.py").write_text("")
        (self.personal / "secret.py").write_text("private")
        (self.personal / "notes.txt").write_text("private")

    def share(self, *args):
        return subprocess.run(
            [ROOT / "share-extension.sh", *args], cwd=self.dir, capture_output=True, text=True,
            env={**os.environ, "CLIPSCRIPT_EXTENSIONS": str(self.personal),
                 "CLIPSCRIPT_REPOSITORY": str(self.remote), "GIT_AUTHOR_NAME": "T",
                 "GIT_AUTHOR_EMAIL": "t@example.org", "GIT_COMMITTER_NAME": "T",
                 "GIT_COMMITTER_EMAIL": "t@example.org"}, timeout=60)

    def branches(self):
        return git("branch", "--format=%(refname:short)", cwd=self.remote).split()

    def assert_fails(self, message, *args):
        result = self.share(*args)
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn(message, result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertEqual(self.branches(), ["main"])

    def test_opens_a_merge_request_with_only_its_own_files(self):
        result = self.share("tint", "six==1.17.0")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sorted(self.branches()), ["extension/tint", "main"])
        changed = git("diff", "--name-only", "main", "extension/tint", cwd=self.remote).split()
        self.assertEqual(changed, ["extensions/tint.py", "extensions/tint/data.txt",
                                   "requirements.txt", "tests/test_ext_tint.py"])
        self.assertEqual(git("show", "extension/tint:requirements.txt", cwd=self.remote),
                         "pillow>=12,<13\nsix==1.17.0\n")
        for text in ("merge_request.create", "merge_request.target=main",
                     "Makes everything green.", "Lib (MIT), https://example.org/lib"):
            self.assertIn(text, result.stdout + result.stderr)

    def test_check_only_sends_nothing(self):
        result = self.share("--check", "tint")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("extensions/tint.py", result.stdout)
        self.assertEqual(self.branches(), ["main"])

    def test_refusals(self):
        self.assert_fails("no extension", "nope")
        self.assert_fails("can't be used", "secret")
        (self.personal / "tint/clip.mp4").write_text("footage")
        self.assert_fails("tint/clip.mp4", "tint")
        (self.personal / "tint/clip.mp4").unlink()
        (self.personal / "test_ext_tint.py").unlink()
        self.assert_fails("test_ext_tint.py", "tint")
        (self.personal / "test_ext_tint.py").write_text("")
        with open(self.personal / "tint.py", "a") as file:
            file.write("# FAIL_TESTS\n")
        self.assert_fails("tests failed", "tint")

    def test_updating_a_proposal(self):
        self.assert_fails("not proposed yet", "--update", "tint")
        self.assertEqual(self.share("tint", "six==1.17.0").returncode, 0)
        with open(self.personal / "tint.py", "a") as file:
            file.write("# better\n")
        result = self.share("--update", "tint", "six==1.17.0")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("# better", git("show", "extension/tint:extensions/tint.py",
                                      cwd=self.remote))
        self.assertEqual(git("show", "extension/tint:requirements.txt", cwd=self.remote)
                         .count("six"), 1)
        self.assertEqual(git("rev-list", "--count", "main..extension/tint",
                             cwd=self.remote).strip(), "2")
        self.assertNotIn("merge_request.create", result.stdout)

    def test_through_a_fork(self):
        fork = self.dir / "fork.git"
        git("clone", "-q", "--bare", str(self.remote), str(fork), cwd=self.dir)
        git("config", "receive.advertisePushOptions", "true", cwd=fork)
        hook = fork / "hooks/post-receive"
        hook.write_text((self.remote / "hooks/post-receive").read_text())
        hook.chmod(0o755)
        # The project has moved on since it was forked.
        (self.dir / "work/news.txt").write_text("new")
        git("add", ".", cwd=self.dir / "work")
        git("commit", "-q", "-m", "news", cwd=self.dir / "work")
        git("push", "-q", str(self.remote), "main", cwd=self.dir / "work")

        result = self.share("--fork", str(fork), "tint")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.branches(), ["main"])
        self.assertIn("extension/tint", git("branch", "--list", cwd=fork) +
                      git("branch", "--format=%(refname:short)", cwd=fork))
        self.assertIn("merge_request.target_project=vaslabs-ltd/clipscript", result.stdout)
        self.assertEqual(git("show", "extension/tint:news.txt", cwd=fork), "new")
        with open(self.personal / "tint.py", "a") as file:
            file.write("# better\n")
        result = self.share("--fork", str(fork), "--update", "tint")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("# better", git("show", "extension/tint:extensions/tint.py", cwd=fork))

    def test_says_when_no_link_came_back(self):
        self.assertIn("No link", self.share("tint").stdout)

    def test_already_shared_or_proposed(self):
        self.assertEqual(self.share("tint").returncode, 0)
        result = self.share("tint")
        self.assertEqual(result.returncode, 1)
        self.assertIn("already proposed", result.stderr)


if __name__ == "__main__":
    unittest.main()
