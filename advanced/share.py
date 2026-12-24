"""Proposes a personal extension to everyone, as a pull request on GitHub.

Only the extension's own files are sent, and only if all tests pass with it.
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from advanced.extension import find, personal_folder
from pipeline.timeline import ScriptError

PROJECT = "vaslabs/clipscript"
REPOSITORY = f"https://github.com/{PROJECT}.git"


def _run(*command, cwd=None):
    try:
        result = subprocess.run(command, cwd=cwd, text=True, capture_output=True,
                                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    except FileNotFoundError:
        raise ScriptError(f"{command[0]} is not installed"
                          + ("; get it from https://cli.github.com, then run: gh auth login"
                             if command[0] == "gh" else "")) from None
    if result.returncode:
        raise ScriptError(f"{' '.join(command[:2])} failed: {result.stderr.strip()}")
    return result.stdout


def _git(*args, cwd=None):
    return _run("git", *args, cwd=cwd)


def _github(*args, cwd=None):
    """git, signed in to GitHub the way gh is."""
    return _git("-c", "credential.https://github.com.helper=!gh auth git-credential",
                *args, cwd=cwd)


def _place_to_push():
    """Where this person can push: the address, and the owner's name if it is a fork."""
    if _run("gh", "api", f"repos/{PROJECT}", "--jq", ".permissions.push").strip() == "true":
        return REPOSITORY, None
    _run("gh", "repo", "fork", PROJECT, "--clone=false")  # does nothing if there is one
    owner = _run("gh", "api", "user", "--jq", ".login").strip()
    return f"https://github.com/{owner}/{PROJECT.split('/')[1]}.git", owner


def _push(target, branch, clone, attempts):
    for left in reversed(range(attempts)):
        try:
            return _github("push", "-q", target, branch, cwd=clone)
        except ScriptError:
            if not left:
                raise
            time.sleep(3)  # GitHub needs a moment to make a new fork


def _description(name):
    for found, description, problem in find():
        if found == name:
            if problem:
                raise ScriptError(f"{name} can't be used: {problem}")
            return description
    raise ScriptError(f"there is no extension {name} in {personal_folder()}")


def _run_tests(clone, empty):
    def run(module):
        return module, subprocess.run(
            ["bash", "./test.sh", f"tests.{module}"], cwd=clone, text=True,
            capture_output=True, env={**os.environ, "CLIPSCRIPT_EXTENSIONS": str(empty)})

    with ThreadPoolExecutor(4) as pool:
        for module, result in pool.map(run, sorted(p.stem for p in
                                                   clone.glob("tests/test_*.py"))):
            if result.returncode:
                raise ScriptError(f"tests failed with this extension, in {module}:\n"
                                  f"{(result.stdout + result.stderr)[-3000:]}")


def share(name, requirements, check_only=False, update=False):
    stem, folder = name.replace("-", "_"), personal_folder()
    _, usage, about, example, uses = _description(name)
    source, test, extra = (folder / f"{stem}.py", folder / f"test_ext_{stem}.py", folder / stem)
    if not source.is_file():
        raise ScriptError(f"there is no extension {name} in {folder}")
    if not test.is_file():
        raise ScriptError(f"write a test for it first, as {test}")
    branch, target, owner = f"extension/{name}", REPOSITORY, None
    if not check_only:
        target, owner = _place_to_push()
        proposed = bool(_github("ls-remote", "--heads", target,
                                f"refs/heads/{branch}").strip())
        if proposed and not update:
            raise ScriptError(f"{name} is already proposed, on the branch {branch}. If that "
                              "one is yours, add your changes to it with --update")
        if update and not proposed:
            raise ScriptError(f"{name} is not proposed yet, so there is nothing to update")

    with tempfile.TemporaryDirectory() as temporary:
        clone, empty = Path(temporary) / "clone", Path(temporary) / "empty"
        empty.mkdir()
        _github("clone", "-q", "--no-local", "--branch", "main", REPOSITORY, str(clone))
        if (clone / f"extensions/{stem}.py").exists():
            raise ScriptError(f"{name} is already shared with everyone")
        if update and not check_only:
            _github("fetch", "-q", target, branch, cwd=clone)
            _git("checkout", "-q", "-b", branch, "FETCH_HEAD", cwd=clone)
        else:
            _git("checkout", "-q", "-b", branch, cwd=clone)
        shutil.copy(source, clone / "extensions")
        shutil.copy(test, clone / "tests")
        paths = [f"extensions/{stem}.py", f"tests/test_ext_{stem}.py"]
        if extra.is_dir():
            shutil.rmtree(clone / "extensions" / stem, ignore_errors=True)
            shutil.copytree(extra, clone / "extensions" / stem,
                            ignore=shutil.ignore_patterns("__pycache__"))
            paths.append(f"extensions/{stem}")
            ignored = _git("ls-files", "-o", "-i", "--exclude-standard", paths[-1], cwd=clone)
            if ignored:
                raise ScriptError(f"these files may not be shared: {', '.join(ignored.split())}")
        listed = (clone / "requirements.txt").read_text(encoding="utf-8").split("\n")
        requirements = [line for line in requirements if line not in listed]
        if requirements:
            with open(clone / "requirements.txt", "a", encoding="utf-8") as file:
                file.writelines(f"{line}\n" for line in requirements)
            paths.append("requirements.txt")
        print("Running all tests with it...", flush=True)
        _run_tests(clone, empty)

        _git("add", *paths, cwd=clone)
        changed = _git("diff", "--cached", "--name-only", cwd=clone).split()
        if not changed:
            raise ScriptError(f"nothing has changed since {name} was proposed")
        print("Files:", *changed, sep="\n  ")
        if check_only:
            print("Everything is ready. Nothing was sent.")
            return
        used = "; ".join(f"{u.name} ({u.licence or 'no licence'}), {u.source}"
                         + (f", approved: {u.approved}" if u.approved else "") for u in uses)
        _git("commit", "-q", "-m",
             f"{'Update' if update else 'Add'} the {name} step\n\n{about}", cwd=clone)
        _push(target, branch, clone, attempts=5 if owner else 1)
        if update:
            print(f"Updated {name}. Its pull request shows the changes.")
            return
        link = _run("gh", "pr", "create", "--repo", PROJECT, "--base", "main",
                    "--head", f"{owner}:{branch}" if owner else branch,
                    "--title", f"Add the {name} step", "--body",
                    f"{about}\n\n`{usage}`\n\nExample: `{example}`\n\n"
                    f"Uses: {used or 'nothing from elsewhere'}", cwd=clone).strip()
        print(f"Proposed {name}: {link}")


def main():
    parser = argparse.ArgumentParser(prog="share-extension.sh", description=__doc__)
    parser.add_argument("name", help="the step's name, such as old-film")
    parser.add_argument("requirements", nargs="*", help="Python packages it needs, "
                                                        "such as numpy==2.4.6")
    parser.add_argument("--check", action="store_true", help="do everything but send it")
    parser.add_argument("--update", action="store_true",
                        help="add your changes to a proposal that is still open")
    args = parser.parse_args()
    try:
        share(args.name, args.requirements, args.check, args.update)
    except ScriptError as error:
        sys.exit(f"error: {error}")


if __name__ == "__main__":
    main()
