# Portable Syntax Tree Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The interpreter runs from a small syntax tree that can also be written and read as JSON.

**Architecture:** `reader` still turns text into brackets and words. A new `parser` turns those into the nodes of `tree`, and `evaluate` runs only those. `portable` converts a tree to and from JSON, for `ast.sh`, `check.sh` and `make-video.sh`.

**Tech Stack:** Python 3.14, its `json`, `unittest`, ffmpeg. No new dependencies.

**Spec:** docs/superpowers/specs/2027-01-01-portable-ast-design.md

## Global Constraints
- The `.clj` syntax, the steps, the `.txt` format and what extensions import from `advanced.extension` don't change.
- Existing scripts give the same ffmpeg arguments. Error wording stays the same.
- Errors are one line, exit status 1, no traceback, earlier output untouched.
- `format` is `"clipscript-ast"`, `version` is `1`.
- A chain of 400 steps works, directly and through JSON. So recursive functions may use only one Python frame per nested call.
- Never open the user's recording. Commit no media. The user pushes and merges.

**Running all tests** (about 50 seconds; must add up to 194 plus the new ones, with no `FAILED`):

```bash
out=$(mktemp -d); ls tests/test_*.py | xargs -n1 basename -s .py | xargs -P 6 -I{} sh -c "./test.sh tests.{} > $out/{}.log 2>&1 || echo FAILED {}"
grep -h '^Ran' $out/*.log | awk '{n+=$2} END {print n " tests"}'
```

## Review Focus
- JSON from a generator without any `at`: messages must not say `None`. Task 1 (`describe`), Task 3.
- Whole numbers in JSON (`2`, not `2.0`): work like `2` in a script. Task 2.
- JSON saved with a byte order mark, as some Windows tools do: is read normally. Task 3.
- Text in JSON that a script can't contain (a line break, half a surrogate pair): a clear error, not a crash while drawing. Task 2.
- `ast.sh` on a broken script: nothing on standard output, the error on standard error. Task 3.

---

### Task 1: The tree, its parser, and the interpreter running from it

**Files:**
- Create: `advanced/tree.py`, `advanced/parser.py`, `tests/test_parser.py`
- Modify: `advanced/evaluate.py` (class `Script`, `evaluate`), `advanced/reader.py` (`LangError.describe`), `advanced/make.py` (`prepare`)
- Modify tests: every `evaluate(read(...))` in `tests/` becomes `evaluate(parse(...))`

**Interfaces, produced:**
- `tree`: frozen dataclasses. `pos` and `name_pos` are `(line, column)` or `None`, and default to `None`:
  - `Script(definitions: tuple, result, source: str | None = None)`
  - `ValueDef(name, value, pos, name_pos)`, `FunctionDef(name, params: tuple[Param, ...], body, pos, name_pos)`, `Param(name, pos)`
  - `Call(name, args: tuple, pos, name_pos)`, `Name(name, pos)`, `Range(start, end, pos)`
  - `Text(value, pos)`, `Number(value, pos)`, `Option(value, pos)`, `Time(seconds, pos)`, `Length(seconds, pos)`
- `parser.parse(text: str) -> tree.Script`; raises `LangError`
- `evaluate.evaluate(script: tree.Script, folder) -> Video`; `Script(folder).run(script: tree.Script)`

- [ ] **Step 1: Write the failing tests** in `tests/test_parser.py`

```python
def test_threading_becomes_nested_calls(self):
    got = parse("(-> rec (cut [00:01 00:03]) vertical)").result
    cut = Call("cut", (Name("rec", (1, 5)),
                       Range(Time(1, (1, 15)), Time(3, (1, 21)), (1, 14))), (1, 9), (1, 10))
    self.assertEqual(got, Call("vertical", (cut,), (1, 29), (1, 29)))

def test_odd_threads_mean_what_they_did(self):
    for odd, plain in (("(-> rec)", "rec"), ("(-> rec ->)", "rec"),
                       ("(-> rec (-> (mute) vertical))", "(-> rec mute vertical)")):
        self.assertEqual(names(parse(odd).result), names(parse(plain).result))

def test_definitions(self):
    script = parse('(def a 1s)\n(defn f [v w] (text v w :top))\n(f a "x")')
    self.assertEqual(script.definitions[0], ValueDef("a", Length(1, (1, 8)), (1, 1), (1, 6)))
    self.assertEqual(script.definitions[1].params, (Param("v", (2, 10)), Param("w", (2, 12))))

def test_unknown_steps_are_left_to_the_interpreter(self):
    self.assertEqual(parse("(no-such-step 1)").result.name, "no-such-step")

def test_mistakes_of_shape(self):
    for text, message, pos in (
            ("", "makes no video", (1, 1)), ("1 2", "one video", (1, 3)),
            ("(def a)", "def is used like", (1, 1)), ("(defn f v v)", "defn is used like", (1, 1)),
            ("(def 1 2)", "expected a name", (1, 6)), ("(join (def a 1))", "top level", (1, 8)),
            ("()", "brackets are empty", (1, 1)), ("(->)", "-> is used like", (1, 1)),
            ("(1 2)", r"name of a step after \(", (1, 2)), ("(-> 1 2)", "pass a video through", (1, 7)),
            ("[00:01]", "a range is two times", (1, 1)), ("(f ->)", "-> is a step, not a value", (1, 4))):
```

  The last one checks message and `pos` like `test_reader.py` does. `names(node)` is a helper giving nested `(name, *args)` tuples without positions. In `tests/test_evaluate.py` add:

```python
def test_long_chains(self):
    self.assertEqual(self.run_script(REC + "(-> rec" + " (zoom 1.1)" * 400 + ")").length, 6)

def test_generated_nodes_have_no_position(self):
    with self.assertRaises(LangError) as caught:
        evaluate(Script((), Call("cutt", ())), self.folder)
    self.assertRegex(caught.exception.describe("x.json"), r"^x\.json: unknown step cutt")
```

- [ ] **Step 2: Run** `./test.sh tests.test_parser tests.test_evaluate`. Expected: FAIL, no module `advanced.parser`.
- [ ] **Step 3: Write `tree.py` and `parser.py`.** Move the shape checks out of `Script.run`, `_def`, `_defn`, `_check` and `_check_step` with their exact messages. `->` is a loop that wraps the value so far in a `Call`; a `(-> ...)` inside it continues with that value as its first. A threaded call's `pos` is its step's brackets, or the bare name.
- [ ] **Step 4: Make `evaluate.py` run the tree.** Remove `_thread`, `_head` and `Value`'s use as a syntax node. Names, duplicates, step lookups, argument checks, that a range's ends are times in order, and `MAX_EVALUATIONS` stay here. `Option`, `Time` and `Length` become `reader.Keyword`, `reader.Time` and `reader.Length` values, because steps and extensions expect those. In `describe`, a missing position leaves out `line:column`, and a call in the trail becomes `in name`. `prepare` uses `parse` and describes errors with `script.source or script_path`.
- [ ] **Step 5: Switch the existing tests to `parse`.** Change an expected position only where the spec lists the difference, and say so in the commit message.
- [ ] **Step 6: Run all tests.** Expected: no `FAILED`.
- [ ] **Step 7: Compare with main.** In a scratch script, unpack `git archive main` into a new folder outside the project. For every `clojure` block in `README.md` and `SKILL.md` that is a whole script, plus the one in `2026-12-24-clj-language-design.md`, compare `prepare(script)[1]` from both versions, using generated media. Expected: identical lists.
- [ ] **Step 8: Commit** "Run .clj scripts from a syntax tree".

### Task 2: The tree as JSON

**Files:** Create `advanced/portable.py`, `tests/test_portable.py`

**Interfaces:**
- Consumes: `tree` and `parser.parse` from Task 1
- Produces: `portable.dumps(script: tree.Script) -> str`, `portable.loads(text: str) -> tree.Script`; `loads` raises `ScriptError`

- [ ] **Step 1: Write the failing tests**

```python
def test_exact_form(self):
    self.assertEqual(json.loads(dumps(parse("(mute rec)"))), {
        "format": "clipscript-ast", "version": 1, "definitions": [],
        "result": {"type": "call", "name": "mute", "at": [1, 1], "name_at": [1, 2],
                   "args": [{"type": "name", "name": "rec", "at": [1, 7]}]}})

def test_every_form_survives(self):   # SCRIPT uses every node type, comments and escapes
    self.assertEqual(loads(dumps(parse(SCRIPT))), parse(SCRIPT))

def test_long_chains_survive(self):
    script = parse("(-> rec" + " (zoom 1.1)" * 400 + ")")
    self.assertEqual(dumps(loads(dumps(script))), dumps(script))

def test_whole_numbers_and_extra_fields(self):
    got = loads(document({"type": "number", "value": 2, "note": "mine"})).result
    self.assertEqual((got, type(got.value)), (Number(2.0), float))

def test_broken_documents(self):
    for text, message in (
            ("{", "not valid JSON"), ("[]", "not a Clipscript syntax tree"),
            ('{"format": "clipscript-ast", "version": 2}', "version 2.*version 1"),
            (document({"type": "loop"}), "result: unknown type loop"),
            (document({"type": "call", "name": "mute"}), "result: args is missing"),
            (document({"type": "call", "name": "a b", "args": []}), "result: .*name"),
            (document({"type": "call", "name": "f", "args": [{"type": "number", "value": "2"}]}),
             r"result\.args\[0\]: value has to be a number"),
            (document({"type": "number", "value": True}), "has to be a number"),
            (document({"type": "number", "value": float("inf")}), "has to be a number"),
            (document({"type": "time", "seconds": -1}), "can't be negative"),
            (document({"type": "text", "value": "a\nb"}), "line break"),
            (document({"type": "text", "value": "\ud800"}), "valid text"),
            (document({"type": "name", "name": "rec", "at": [0, 1]}), "at has to be")):
```

  `document(result)` is a helper that returns a valid document around `result` as JSON.

- [ ] **Step 2: Run** `./test.sh tests.test_portable`. Expected: FAIL, no module `advanced.portable`.
- [ ] **Step 3: Implement.** Names and options must match the reader's own patterns. `source` must be one line of valid text. Messages start with the path to the node, such as `definitions[0].body.args[1]`. Write without `indent`: Python's indenting encoder hits the recursion limit on long chains.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** "Write and read the syntax tree as JSON".

### Task 3: Commands and the reference page

**Files:**
- Create: `ast.sh`, `advanced/ast.py`, `docs/ast.md`, `tests/test_ast_command.py`
- Modify: `advanced/make.py` (`prepare`), `advanced/check.py`, `make_video.py`, usage comments in `make-video.sh` and `check.sh`, `README.md`, `tests/test_helpers.py` (`AnyFolder`), `tests/test_dispatch.py`

**Interfaces:**
- Consumes: `parse`, `dumps`, `loads`
- Produces: `./ast.sh goal.clj` prints JSON with `source` set to the file's name. `prepare` reads a name ending in `.json` with `loads`, as `utf-8-sig`.

- [ ] **Step 1: Write the failing tests**, running the real commands on generated media:
  - `test_same_video_through_json`: for a script with `def`, `defn`, `->`, `join`, `slow`, `text`, `music` and the `shake` extension, `prepare("goal.clj")[1] == prepare("goal.ast.json")[1]`, where the JSON is `ast.sh`'s output. Also `make-video.sh goal.ast.json out.mp4` makes `out.mp4`.
  - `test_mistakes_name_the_script`: a cut outside the recording, checked through JSON, starts with `error: goal.clj:2:`; with `source`, `at` and `name_at` removed it starts with `error: goal.ast.json: ` and contains no `None`.
  - `test_files_are_found_next_to_the_json`: run from another folder.
  - `test_byte_order_mark`: a document starting with `\ufeff` passes `check.sh`.
  - `test_broken_script_prints_nothing`: `ast.sh` on `(cut` has empty stdout, status 1, stderr `error: goal.clj:1:1: this ( is never closed`.
  - `test_unknown_steps_can_be_printed`: `ast.sh` on `(no-such-step 1)` has status 0.
  - `test_the_page_is_right`: every `json` block in `docs/ast.md` that has a `format` passes `loads`, and the page names every node type.
  - In `test_dispatch.py`: `make-video.sh rec.mkv goal.ast.json` says "names its own recordings". In `AnyFolder`: add `("ast.sh", "goal.clj")`, and `ast`, `tree`, `parser` and `portable` to the decoy modules.
- [ ] **Step 2: Run** `./test.sh tests.test_ast_command tests.test_dispatch tests.test_helpers`. Expected: FAIL.
- [ ] **Step 3: Implement the commands.** `ast.sh` follows `check.sh`. A mistake or too deep nesting is reported as in `prepare`.
- [ ] **Step 4: Write `docs/ast.md`**: what it is for, the node table, positions, where files are looked up, what the interpreter checks, what another interpreter has to provide itself (the steps and extensions), what a new version number means, and one whole example with its `.clj`. In the README, add `ast.sh` to Helpers and one line linking the page.
- [ ] **Step 5: Run all tests**, then once more with ffmpeg 7 first in `PATH` (`.worktrees/studio/.superpowers/sdd/2026-12-29-clipscript-studio/lead-tools/ff7/bin`). Expected: no `FAILED` either time.
- [ ] **Step 6: Commit** "Add ast.sh, and run scripts from their syntax tree as JSON".
- [ ] **Step 7: Hand over.** Give the user these checks, and wait for their answer:
  1. Push the branch and open the pull request; its tests are green.
  2. Make one of your real videos from its `.clj` with this branch: it looks as before.
  3. Make it again through `ast.sh` and the JSON file: the same video.
  4. Read `docs/ast.md`: would it be enough to write an interpreter from?
