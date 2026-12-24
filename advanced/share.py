"""Proposes a personal extension to everyone, as a merge request.

Only the extension's own files are sent, and only if all tests pass with it.
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from advanced.extension import find, personal_folder
from pipeline.timeline import ScriptError

PROJECT = "vaslabs-ltd/clipscript"
REPOSITORY = f"git@gitlab.com:{PROJECT}.git"


def _git(*args, cwd=None):
    result = subprocess.run(["git", *args], cwd=cwd, text=True, capture_output=True,
                            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    if result.returncode:
        raise ScriptError(f"git {args[0]} failed: {result.stderr.strip()}")
    return result.stdout or result.stderr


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


def share(name, requirements, check_only=False, update=False, fork=None):
    stem, folder = name.replace("-", "_"), personal_folder()
    _, usage, about, example, uses = _description(name)
    source, test, extra = (folder / f"{stem}.py", folder / f"test_ext_{stem}.py", folder / stem)
    if not source.is_file():
        raise ScriptError(f"there is no extension {name} in {folder}")
    if not test.is_file():
        raise ScriptError(f"write a test for it first, as {test}")
    repository = os.environ.get("CLIPSCRIPT_REPOSITORY", REPOSITORY)
    branch = f"extension/{name}"
    target = fork or repository  # where the branch goes; the request is always to ours
    proposed = bool(_git("ls-remote", "--heads", target, f"refs/heads/{branch}").strip())
    if proposed and not update:
        raise ScriptError(f"{name} is already proposed, on the branch {branch}. If that "
                          "one is yours, add your changes to it with --update")
    if update and not proposed:
        raise ScriptError(f"{name} is not proposed yet, so there is nothing to update")

    with tempfile.TemporaryDirectory() as temporary:
        clone, empty = Path(temporary) / "clone", Path(temporary) / "empty"
        empty.mkdir()
        _git("clone", "-q", "--no-local", "--branch", "main", repository,
             str(clone))
        if (clone / f"extensions/{stem}.py").exists():
            raise ScriptError(f"{name} is already shared with everyone")
        if update:
            _git("fetch", "-q", target, branch, cwd=clone)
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
        # Push options can't contain line breaks, and GitLab shows this as Markdown.
        description = " <br> ".join((about, f"`{usage}`", f"Example: `{example}`",
                                     f"Uses: {used or 'nothing from elsewhere'}"))
        options = [] if update else [
            "-o", "merge_request.create", "-o", "merge_request.target=main",
            *(("-o", f"merge_request.target_project={PROJECT}") if fork else ()),
            "-o", f"merge_request.title=Add the {name} step",
            "-o", f"merge_request.description={' '.join(description.split())}"]
        answer = _git("push", *options, target, branch, cwd=clone)
        print(answer.strip())
        print(f"{'Updated' if update else 'Proposed'} {name} on the branch {branch}.")
        link = re.search(r"https?://\S+/merge_requests/\d+", answer)
        print(f"Merge request: {link[0]}" if link else
              "No link to a merge request came back, so check on GitLab that it was opened.")


def main():
    parser = argparse.ArgumentParser(prog="share-extension.sh", description=__doc__)
    parser.add_argument("name", help="the step's name, such as old-film")
    parser.add_argument("requirements", nargs="*", help="Python packages it needs, "
                                                        "such as numpy==2.4.6")
    parser.add_argument("--check", action="store_true", help="do everything but send it")
    parser.add_argument("--update", action="store_true",
                        help="add your changes to a proposal that is still open")
    parser.add_argument("--fork", metavar="ADDRESS",
                        help="your own copy of the project on GitLab, such as "
                             "git@gitlab.com:you/clipscript.git, if you can't push to ours")
    args = parser.parse_args()
    try:
        share(args.name, args.requirements, args.check, args.update, args.fork)
    except ScriptError as error:
        sys.exit(f"error: {error}")


if __name__ == "__main__":
    main()
