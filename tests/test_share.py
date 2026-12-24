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
        self.remote = self.bare(work, "remote.git")
        # Stands in for GitHub's tool, and writes down what it was asked.
        self.asked = self.dir / "asked.txt"
        self.fork = self.dir / "fork.git"
        tool = self.dir / "bin/gh"
        tool.parent.mkdir()
        tool.write_text(f"""#!/bin/sh
printf '%s\\n' "$*" >> "{self.asked}"
case "$1 $2" in
  "api repos/vaslabs/clipscript") echo "${{MAY_PUSH:-true}}" ;;
  "api user") echo someone ;;
  "repo fork") [ -d "{self.fork}" ] || git clone -q --bare "{self.remote}" "{self.fork}" ;;
  "pr create") echo https://github.com/vaslabs/clipscript/pull/7 ;;
esac
""")
        tool.chmod(0o755)
        self.personal = self.dir / "personal"
        (self.personal / "tint").mkdir(parents=True)
        (self.personal / "tint.py").write_text(
            GOOD % ('Used("Lib", "https://example.org/lib", "MIT")', GREEN))
        (self.personal / "tint/data.txt").write_text("data")
        (self.personal / "test_ext_tint.py").write_text("")
        (self.personal / "secret.py").write_text("private")
        (self.personal / "notes.txt").write_text("private")

    def bare(self, source, name):
        git("clone", "-q", "--bare", str(source), str(self.dir / name), cwd=self.dir)
        return self.dir / name

    def requests(self):
        asked = self.asked.read_text() if self.asked.exists() else ""
        return asked.count("pr create")

    def share(self, *args, **settings):
        return subprocess.run(
            [ROOT / "share-extension.sh", *args], cwd=self.dir, capture_output=True, text=True,
            env={**os.environ, "CLIPSCRIPT_EXTENSIONS": str(self.personal),
                 "PATH": f"{self.dir / 'bin'}:{os.environ['PATH']}",
                 # Sends what is meant for GitHub to the folders of this test.
                 "GIT_CONFIG_COUNT": "2",
                 "GIT_CONFIG_KEY_0": f"url.{self.remote}.insteadOf",
                 "GIT_CONFIG_VALUE_0": "https://github.com/vaslabs/clipscript.git",
                 "GIT_CONFIG_KEY_1": f"url.{self.fork}.insteadOf",
                 "GIT_CONFIG_VALUE_1": "https://github.com/someone/clipscript.git",
                 "GIT_AUTHOR_NAME": "T", "GIT_AUTHOR_EMAIL": "t@example.org",
                 "GIT_COMMITTER_NAME": "T", "GIT_COMMITTER_EMAIL": "t@example.org",
                 **settings}, timeout=60)

    def branches(self):
        return git("branch", "--format=%(refname:short)", cwd=self.remote).split()

    def assert_fails(self, message, *args):
        result = self.share(*args)
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn(message, result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        self.assertEqual(self.branches(), ["main"])

    def test_opens_a_pull_request_with_only_its_own_files(self):
        result = self.share("tint", "six==1.17.0")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sorted(self.branches()), ["extension/tint", "main"])
        changed = git("diff", "--name-only", "main", "extension/tint", cwd=self.remote).split()
        self.assertEqual(changed, ["extensions/tint.py", "extensions/tint/data.txt",
                                   "requirements.txt", "tests/test_ext_tint.py"])
        self.assertEqual(git("show", "extension/tint:requirements.txt", cwd=self.remote),
                         "pillow>=12,<13\nsix==1.17.0\n")
        asked = self.asked.read_text()
        for text in ("--repo vaslabs/clipscript", "--base main", "--head extension/tint",
                     "Makes everything green.", "Lib (MIT), https://example.org/lib"):
            self.assertIn(text, asked)
        self.assertNotIn("repo fork", asked)
        self.assertIn("https://github.com/vaslabs/clipscript/pull/7", result.stdout)

    def test_check_only_sends_nothing(self):
        result = self.share("--check", "tint")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("extensions/tint.py", result.stdout)
        self.assertEqual(self.branches(), ["main"])
        self.assertFalse(self.asked.exists())  # so it needs no account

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
        self.assertEqual(self.requests(), 1)

    def test_without_access_it_goes_through_a_fork(self):
        self.bare(self.remote, "fork.git")
        # The project has moved on since it was forked.
        (self.dir / "work/news.txt").write_text("new")
        git("add", ".", cwd=self.dir / "work")
        git("commit", "-q", "-m", "news", cwd=self.dir / "work")
        git("push", "-q", str(self.remote), "main", cwd=self.dir / "work")

        result = self.share("tint", MAY_PUSH="false")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.branches(), ["main"])
        self.assertEqual(git("show", "extension/tint:news.txt", cwd=self.fork), "new")
        self.assertIn("--head someone:extension/tint", self.asked.read_text())
        with open(self.personal / "tint.py", "a") as file:
            file.write("# better\n")
        result = self.share("--update", "tint", MAY_PUSH="false")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("# better",
                      git("show", "extension/tint:extensions/tint.py", cwd=self.fork))
        self.assertEqual(self.requests(), 1)

    def test_without_the_github_tool(self):
        (self.dir / "bin/gh").write_text("#!/bin/sh\necho 'run: gh auth login' >&2; exit 4\n")
        self.assert_fails("gh auth login", "tint")

    def test_already_shared_or_proposed(self):
        self.assertEqual(self.share("tint").returncode, 0)
        result = self.share("tint")
        self.assertEqual(result.returncode, 1)
        self.assertIn("already proposed", result.stderr)


if __name__ == "__main__":
    unittest.main()
