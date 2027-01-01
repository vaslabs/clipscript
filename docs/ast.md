# The syntax tree

A `.clj` script is first turned into a syntax tree, and the video is made from that tree.
You can get the tree as JSON, change it or write your own, and make a video from it:

```bash
./ast.sh goal.clj > goal.ast.json
./check.sh goal.ast.json
./make-video.sh goal.ast.json final.mp4
```

So without changing Clipscript, in any programming language, you can write:

- **a program that changes scripts**: read the tree, change it, write it;
- **your own syntax**: a parser that writes this tree;
- **another interpreter**: a program that makes videos from this tree.

## The document

| Field | |
|---|---|
| `format` | always `"clipscript-ast"` |
| `version` | `1`. It goes up when older programs could misread a tree |
| `source` | optional: the name of the script, for messages. It is never opened |
| `definitions` | a list of `value` and `function` nodes, in order |
| `result` | the expression that makes the video, or `null` if the script has none yet |

The file is UTF-8 and its name ends in `.json`. Files named in the tree are looked up next
to it.

## Nodes

Each node has a `type`.

Definitions:

| `type` | Fields | In a script |
|---|---|---|
| `value` | `name`, and `value`: an expression | `(def name value)` |
| `function` | `name`, `params`: a list of `param` nodes, and `body`: an expression | `(defn name [a b] body)` |
| `param` | `name` | |

Expressions:

| `type` | Fields | In a script |
|---|---|---|
| `call` | `name`: of a step or a function, and `args`: a list of expressions | `(cut rec moment)` |
| `name` | `name`: of a value or a param | `rec` |
| `range` | `start` and `end`: expressions that give a time | `[01:10 01:25]` |
| `text` | `value`, without line breaks | `"words"` |
| `number` | `value` | `0.5` |
| `option` | `value`, without the colon | `:top` |
| `time` | `seconds`, from 0: a moment on the video's clock | `01:10` |
| `length` | `seconds`, from 0: an amount of time | `1s` |

There is no node for `->`. `(-> rec (cut moment) vertical)` is the same tree as
`(vertical (cut rec moment))`: the video is always the first argument.

Any node may have `at`, its line and column in the script, both counted from 1.
Definitions and calls may also have `name_at`, the position of their name. They are only
for messages, so leave them out of nodes you make. Fields that aren't listed here are
ignored.

Names start with a letter from A to Z, small or capital, or `_`. After that come letters,
digits, `_`, `-`, `!` and `?`. Options start with such a letter too, followed by letters,
digits, `_` and `-`.

## What a tree means

- Definitions are worked out in order. Each can use only what is defined before it, so a
  function can't call itself.
- A name is used once: not for two definitions, nor for a param and a definition
  before it. Names of built-in steps are taken. Names of extensions may be reused before their first use.
- A function's body sees its params and the values defined before it.
- Steps and functions aren't values: a `name` can't refer to one.
- A range ends after it starts.
- The result has to be a video.
- Calls can be nested about 490 deep, and each step of a `->` is one level. Working out a
  script may take at most 10,000 expressions, counting a function's body each time it is
  used.

`check.sh` checks all of this, and the arguments of each step. `ast.sh` only checks the
shape of a script, so it also prints trees with steps you don't have.

**If you write an interpreter**, the tree doesn't give you the steps. `./steps.sh` lists
them and the extensions. What they do is in
[`advanced/video.py`](../advanced/video.py), [`advanced/graph.py`](../advanced/graph.py)
and [`extensions/`](../extensions). How times follow a video through `cut`, `slow` and
`join` is described under "Clock" in
[the design of the language](superpowers/specs/2026-12-24-clj-language-design.md).

## Example

```clojure
(def rec (video "recording.mkv"))

(defn replay [v when]
  (-> v (cut when) (slow 0.5)))

(-> rec
    (replay [04:02 04:09.5])
    (text "Again" :top)
    (fade-out 1s))
```

`ast.sh` prints this on one line, because deep trees become very large when indented. For
a readable version, add `| python3 -m json.tool`.

```json
{
  "format": "clipscript-ast",
  "version": 1,
  "source": "goal.clj",
  "definitions": [
    {
      "type": "value",
      "name": "rec",
      "value": {
        "type": "call",
        "name": "video",
        "args": [{"type": "text", "value": "recording.mkv", "at": [1, 17]}],
        "at": [1, 10],
        "name_at": [1, 11]},
      "at": [1, 1],
      "name_at": [1, 6]},
    {
      "type": "function",
      "name": "replay",
      "params": [
        {"type": "param", "name": "v", "at": [3, 15]},
        {"type": "param", "name": "when", "at": [3, 17]}],
      "body": {
        "type": "call",
        "name": "slow",
        "args": [
          {
            "type": "call",
            "name": "cut",
            "args": [
              {"type": "name", "name": "v", "at": [4, 7]},
              {"type": "name", "name": "when", "at": [4, 14]}],
            "at": [4, 9],
            "name_at": [4, 10]},
          {"type": "number", "value": 0.5, "at": [4, 26]}],
        "at": [4, 20],
        "name_at": [4, 21]},
      "at": [3, 1],
      "name_at": [3, 7]}],
  "result": {
    "type": "call",
    "name": "fade-out",
    "args": [
      {
        "type": "call",
        "name": "text",
        "args": [
          {
            "type": "call",
            "name": "replay",
            "args": [
              {"type": "name", "name": "rec", "at": [6, 5]},
              {
                "type": "range",
                "start": {"type": "time", "seconds": 242, "at": [7, 14]},
                "end": {"type": "time", "seconds": 249.5, "at": [7, 20]},
                "at": [7, 13]}],
            "at": [7, 5],
            "name_at": [7, 6]},
          {"type": "text", "value": "Again", "at": [8, 11]},
          {"type": "option", "value": "top", "at": [8, 19]}],
        "at": [8, 5],
        "name_at": [8, 6]},
      {"type": "length", "seconds": 1, "at": [9, 15]}],
    "at": [9, 5],
    "name_at": [9, 6]}}
```
