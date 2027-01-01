"""Turns what the reader found in a .clj script into a syntax tree.

Only the shape of the script is checked here. Whether names and steps exist, and take
these arguments, is for the interpreter.
"""
from advanced import tree
from advanced.reader import (Keyword, LangError, Length, List, Number, String, Symbol,
                             Time, Vector)

_LITERALS = {String: tree.Text, Number: tree.Number, Keyword: tree.Option,
             Time: tree.Time, Length: tree.Length}


def parse(nodes):
    """The tree.Script of a whole script, from the result of reader.read."""
    definitions, result = [], None
    for node in nodes:
        if result is not None:
            raise LangError("a script makes one video, in its last expression; "
                            "give the ones before it a name with def", node.pos)
        head = _head(node)
        if head == "def":
            definitions.append(_def(node))
        elif head == "defn":
            definitions.append(_defn(node))
        else:
            result = _expression(node)
    return tree.Script(tuple(definitions), result)


def _head(node):
    if isinstance(node, List) and node.value and isinstance(node.value[0], Symbol):
        return node.value[0].value
    return None


def _new_name(node):
    if not isinstance(node, Symbol) or node.value == "->":
        raise LangError("expected a name here", node.pos)
    return node.value


def _def(node):
    if len(node.value) != 3:
        raise LangError("def is used like (def name value)", node.pos)
    _, name, value = node.value
    return tree.ValueDef(_new_name(name), _expression(value), node.pos, name.pos)


def _defn(node):
    if len(node.value) != 4 or not isinstance(node.value[2], Vector):
        raise LangError("defn is used like (defn name [video words] (step ...))", node.pos)
    _, name, params, body = node.value
    return tree.FunctionDef(
        _new_name(name), tuple([tree.Param(_new_name(p), p.pos) for p in params.value]),
        _expression(body), node.pos, name.pos)


# Scripts can be nested deeply, so an expression in another one takes one Python call.

def _expression(node):
    if isinstance(node, Symbol):
        if node.value in ("->", "def", "defn"):
            raise LangError(f"{node.value} is a step, not a value; use it like "
                            f"({node.value} ...)", node.pos)
        return tree.Name(node.value, node.pos)
    if isinstance(node, Vector):
        if len(node.value) != 2:
            raise LangError("a range is two times, such as [01:10 01:25]", node.pos)
        start, end = node.value
        return tree.Range(_expression(start), _expression(end), node.pos)
    if isinstance(node, List):
        if not node.value:
            raise LangError("these brackets are empty", node.pos)
        if _head(node) == "->":
            return _thread(node)
        name, *args = node.value
        return tree.Call(_step_name(name), tuple([_expression(arg) for arg in args]),
                         node.pos, name.pos)
    return _LITERALS[type(node)](node.value, node.pos)


def _step_name(node):
    if not isinstance(node, Symbol):
        raise LangError("expected the name of a step after (", node.pos)
    if node.value in ("def", "defn"):
        raise LangError(f"{node.value} only works at the top level of a script", node.pos)
    return node.value


def _thread(node, video=None):
    """(-> video (a 1) b) as (b (a video 1)).

    A -> that is itself a step is given the video from outside.
    """
    steps = node.value[1:]
    if not steps:
        raise LangError("-> is used like (-> video (step ...) (step ...))", node.pos)
    if video is None:
        first, *steps = steps
        video = _expression(first)
    for step in steps:
        if isinstance(step, Symbol):
            if step.value != "->":
                video = tree.Call(_step_name(step), (video,), step.pos, step.pos)
        elif not isinstance(step, List):
            raise LangError("-> can only pass a video through steps, "
                            "such as (cut [01:10 01:25])", step.pos)
        elif not step.value:
            raise LangError("these brackets are empty", step.pos)
        elif _head(step) == "->":
            video = _thread(step, video)
        else:
            name, *args = step.value
            video = tree.Call(_step_name(name),
                              (video, *[_expression(arg) for arg in args]),
                              step.pos, name.pos)
    return video
