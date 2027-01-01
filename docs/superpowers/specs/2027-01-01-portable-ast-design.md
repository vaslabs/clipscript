# Portable syntax tree for .clj scripts: design

## Intent
Put a small, documented syntax tree (AST) between the parser and the interpreter, and
let it be written and read as JSON. Others can then build on the tree instead of the
text: preprocessors, other syntaxes, interpreters in languages other than Python.

## Today
`advanced/reader.py` turns text into brackets and words. `advanced/evaluate.py` gives
them meaning (`def`, `defn`, `->`) while running them, so nobody else can reuse that part.

## Goals
- The interpreter runs only from the AST, whether it came from text or from JSON.
- The JSON form is versioned and documented well enough to use without reading our code.
- Existing scripts make the same videos.

## Non-goals
- Preprocessors, or a way to find and run them. They were an example of what this allows.
- A second interpreter, or opening scripts in Studio.
- Changes to the `.clj` syntax, the steps or the `.txt` format.
- Turning an AST back into `.clj` text.

## Approaches
1. **An AST of the language's meaning, with a JSON form (chosen).** Other programs don't
   have to know how `.clj` is written.
2. Today's bracket tree as JSON. Less work, but everyone has to work out `def`, `defn`
   and `->` again.
3. The finished ffmpeg plan as JSON. Names and functions are gone, so there is little
   left to build on.

## Flow

    goal.clj --read--> brackets --parse--> AST --interpret--> video
                                           ^ |
                                           | v
                                      goal.ast.json

    ./ast.sh goal.clj > goal.ast.json
    ./check.sh goal.ast.json
    ./make-video.sh goal.ast.json [final.mp4]

## The tree

| Node | Fields |
|---|---|
| script | `format` "clipscript-ast", `version` 1, `source`?, `definitions`, `result` |
| `value` (definition) | `name`, `value` |
| `function` (definition) | `name`, `params`: a list of `param`, each with a `name`; `body` |
| `call` | `name`, `args` |
| `name` | `name` |
| `range` | `start`, `end`: any expression |
| `text`, `number`, `option` | `value` |
| `time`, `length` | `seconds` |

Every node except the script has a `type`, and may have `at`: its `[line, column]` in the
source. Definitions and calls may also have `name_at`, the position of their name, because
some mistakes are about the name and some about the whole. Generated nodes leave both out.
`result` is `null` for a script that only has definitions so far.

`(-> rec (cut [00:01 00:03]) vertical)` becomes:

```json
{"type": "call", "name": "vertical", "args": [
  {"type": "call", "name": "cut", "args": [
    {"type": "name", "name": "rec"},
    {"type": "range", "start": {"type": "time", "seconds": 1},
                      "end": {"type": "time", "seconds": 3}}]}]}
```

## Rules
- **The parser checks shape; the interpreter checks meaning.** Unknown names and steps and
  wrong arguments are the interpreter's, because the steps depend on installed extensions.
  So `ast.sh` can print a script whose steps don't exist here.
- `->` is gone from the tree: it becomes nested calls, each with its step's position.
- Files named in an AST are looked up next to the JSON file, as they are for a script.
- `source` is only a name for messages: `goal.clj:10:22: ...`. Without `at`, a message has
  no line and column; without `source`, it names the JSON file.
- An unknown version or node type, or a missing or wrong field, is a one-line error saying
  where in the JSON it is. Extra fields are ignored, so tools can add notes.
- The JSON is untrusted input like a script is: reading it runs nothing, and the same
  limits apply.

## What changes for existing scripts
Videos stay the same, and so does the wording of messages. The small differences:
- A script with several mistakes may report another one first. Mistakes of shape are now
  found before all others.
- A message about the result of a whole `(-> ...)` points at its last step instead of at
  the `->`.
- A range without exactly two ends is refused even in a function that is never used.
- A `->` of about 1,000 to 2,000 `cut` steps, which used to work, is now nested too deeply.
  Other steps already stopped at about 500.
- `(-> rec (-> mute))` used to be refused and now works.

## Testing
- Existing tests are the regression and aren't edited. Before the rewrite, more tests are
  added that only use the real commands, and pass on the old code.
- A set of scripts covering every form gives the same ffmpeg arguments directly and
  through JSON.
- A chain of 400 steps still works, directly and through JSON.
- Broken JSON documents give one-line errors.
- The full `./test.sh` passes, also with ffmpeg 7, which GitHub uses.

## Delivery
Merging to main reaches everyone with the plugin, so this ends with a list of things for
Vasilis to check before merging.

## Left to the builder
Module and class names, and where the format's reference page lives (it needs one, linked
from the README).
