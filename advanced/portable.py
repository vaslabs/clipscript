"""The syntax tree as JSON, for programs in any language. docs/ast.md describes it."""
import json
import math

from advanced import tree
from advanced.reader import NAME, OPTION
from pipeline.timeline import ScriptError

FORMAT, VERSION = "clipscript-ast", 1


def dumps(script):
    """The tree as one line of JSON; indenting makes deep trees very large."""
    document = {"format": FORMAT, "version": VERSION}
    if script.source is not None:
        document["source"] = script.source
    document["definitions"] = [_write(node) for node in script.definitions]
    document["result"] = script.result and _write(script.result)
    return json.dumps(document, ensure_ascii=False)


def _number(value):
    return int(value) if value.is_integer() else value


# Trees can be deep, so a node in another one takes one Python call in both directions.

def _write(node):
    match node:
        case tree.Name(name):
            data = {"type": "name", "name": name}
        case tree.Call(name, args):
            data = {"type": "call", "name": name, "args": [_write(arg) for arg in args]}
        case tree.Range(start, end):
            data = {"type": "range", "start": _write(start), "end": _write(end)}
        case tree.Text(value):
            data = {"type": "text", "value": value}
        case tree.Option(value):
            data = {"type": "option", "value": value}
        case tree.Number(value):
            data = {"type": "number", "value": _number(value)}
        case tree.Time(seconds):
            data = {"type": "time", "seconds": _number(seconds)}
        case tree.Length(seconds):
            data = {"type": "length", "seconds": _number(seconds)}
        case tree.Param(name):
            data = {"type": "param", "name": name}
        case tree.ValueDef(name, value):
            data = {"type": "value", "name": name, "value": _write(value)}
        case tree.FunctionDef(name, params, body):
            data = {"type": "function", "name": name,
                    "params": [_write(param) for param in params], "body": _write(body)}
    if node.pos:
        data["at"] = node.pos
    if getattr(node, "name_pos", None):
        data["name_at"] = node.name_pos
    return data


def loads(text):
    """The tree.Script in a JSON document, which may come from anywhere."""
    try:
        document = json.loads(text)
    except ValueError as error:
        raise ScriptError(f"this is not valid JSON: {error}") from None
    if not isinstance(document, dict) or document.get("format") != FORMAT:
        raise ScriptError(f'this is not a Clipscript syntax tree; its format has to be '
                          f'"{FORMAT}"')
    version = _field(document, "version", "the document")
    if type(version) is not int or version != VERSION:
        raise ScriptError(f"this syntax tree has version {version!r}, but this Clipscript "
                          f"reads version {VERSION}")
    source = document.get("source")
    if source is not None and not (isinstance(source, str) and source.isprintable()):
        raise ScriptError("source has to be the name of a file")
    definitions = [_read(node, f"definitions[{i}]", _DEFINITIONS)
                   for i, node in enumerate(_list(document, "definitions", "the document"))]
    result = _field(document, "result", "the document")
    return tree.Script(tuple(definitions),
                       None if result is None else _read(result, "result"), source)


_EXPRESSIONS = ("name", "call", "range", "text", "option", "number", "time", "length")
_DEFINITIONS = ("value", "function")


def _read(data, path, types=_EXPRESSIONS):
    if not isinstance(data, dict):
        raise ScriptError(f"{path}: this has to be a node, such as "
                          '{"type": "name", "name": "rec"}')
    kind = _field(data, "type", path)
    if kind not in types:
        shown = f" {kind}" if isinstance(kind, str) and NAME.fullmatch(kind) else ""
        raise ScriptError(f"{path}: unknown type{shown}; here it can be {', '.join(types)}")
    pos = _position(data, "at", path)
    match kind:
        case "name":
            return tree.Name(_name(data, path), pos)
        case "param":
            return tree.Param(_name(data, path), pos)
        case "call":
            args = [_read(arg, f"{path}.args[{i}]")
                    for i, arg in enumerate(_list(data, "args", path))]
            return tree.Call(_name(data, path), tuple(args), pos,
                             _position(data, "name_at", path))
        case "range":
            return tree.Range(_read(_field(data, "start", path), f"{path}.start"),
                              _read(_field(data, "end", path), f"{path}.end"), pos)
        case "text":
            return tree.Text(_text(data, path), pos)
        case "option":
            value = _field(data, "value", path)
            if not isinstance(value, str) or not OPTION.fullmatch(value):
                raise ScriptError(f"{path}: value has to be an option without its colon, "
                                  "such as top")
            return tree.Option(value, pos)
        case "number":
            return tree.Number(_amount(data, "value", path), pos)
        case "time" | "length":
            seconds = _amount(data, "seconds", path)
            if seconds < 0:
                raise ScriptError(f"{path}: seconds can't be negative")
            return (tree.Time if kind == "time" else tree.Length)(seconds, pos)
        case "value":
            return tree.ValueDef(_name(data, path),
                                 _read(_field(data, "value", path), f"{path}.value"),
                                 pos, _position(data, "name_at", path))
        case "function":
            params = [_read(param, f"{path}.params[{i}]", ("param",))
                      for i, param in enumerate(_list(data, "params", path))]
            return tree.FunctionDef(_name(data, path), tuple(params),
                                    _read(_field(data, "body", path), f"{path}.body"),
                                    pos, _position(data, "name_at", path))


def _field(data, name, path):
    if name not in data:
        raise ScriptError(f"{path}: {name} is missing")
    return data[name]


def _list(data, name, path):
    value = _field(data, name, path)
    if not isinstance(value, list):
        raise ScriptError(f"{path}: {name} has to be a list")
    return value


def _name(data, path):
    value = _field(data, "name", path)
    if not isinstance(value, str) or not NAME.fullmatch(value):
        raise ScriptError(f"{path}: name has to be a name a script could use, such as "
                          "rec or fade-out")
    return value


def _text(data, path):
    value = _field(data, "value", path)
    if not isinstance(value, str):
        raise ScriptError(f"{path}: value has to be text")
    if "\n" in value:
        raise ScriptError(f"{path}: value can't have a line break")
    try:
        value.encode()
    except UnicodeEncodeError:
        raise ScriptError(f"{path}: value is not valid text") from None
    return value


def _amount(data, name, path):
    value = _field(data, name, path)
    try:
        if type(value) in (int, float) and math.isfinite(value):
            return float(value)
    except OverflowError:
        pass
    raise ScriptError(f"{path}: {name} has to be a number")


def _position(data, name, path):
    value = data.get(name)
    if value is None:
        return None
    if (not isinstance(value, list) or len(value) != 2
            or not all(type(part) is int and part > 0 for part in value)):
        raise ScriptError(f"{path}: {name} has to be a line and a column, such as [2, 6]")
    return tuple(value)
