#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Find writes to constants in optimised programs, because such a write ends the program.

    tools/constants.py PROGRAM.ll...

In a release from the seed, a record that only consists of constants is in read-only memory. It can
still be changed in place by a function that is its only owner (upstream issue 426), which other
tests only detect if they run that code. Here, each constant is followed through the LLVM IR of
the program, up to a write without a test for other owners."""

from __future__ import annotations

import re
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

NAME = r'@("[^"]+"|[\w.$]+)'
FUNCTION = re.compile(rf"^define[^@\n]*{NAME}\(([^\n]*)\)[^\n]*\{{\n(.*?)^\}}", re.S | re.M)
PARAMETER = re.compile(r"(%p\d+)")
SLOT = re.compile(r"(%t\d+) = alloca i64")
LOAD = re.compile(r"(%t\d+) = load i64, ptr (%t\d+)$")
STORE = re.compile(r"store \w+ (\S+), ptr (%t\d+)")
CONSTANT = re.compile(r'(%t\d+) = ptrtoint ptr getelementptr inbounds \(i8, ptr @"([^"]*)\.roctor\.[^"]*"')
GLOBAL = re.compile(r'^@"[^"]*\.roctor\.[^"]*" =', re.M)
CALL = re.compile(rf"(?:(%t\d+) = )?(?:\w*tail )?call [^@]*{NAME}\((.*)\)")
ARGUMENT = re.compile(r"(?:i64|ptr) (\S+?)(?:,|$)")
ALONE = re.compile(r"call i1 @cinch\.rc\.unique\(i64 (%t\d+)\)")
CHOICE = re.compile(r"(%t\d+) = (?:phi|select) ")
POINTER = re.compile(r"(%t\d+) = inttoptr i64 (\S+) to ptr")
FIELD = re.compile(r"(%t\d+) = getelementptr inbounds i8, ptr (%t\d+), i64 \d+$")
RETURN = re.compile(r"ret i64 (\S+)")

# Code of the standard library for ARM. It's also in programs for x86-64, where it isn't used.
ELSEWHERE = ("text/sha512.one-shot",)

type Source = int | str
"""The origin of a value: the index of a parameter, or the function with the constant."""


class Program:
    def __init__(self, text: str) -> None:
        self.functions: dict[str, tuple[list[str], list[str]]] = {}
        for found in FUNCTION.finditer(text):
            name, parameters, body = found[1].strip('"'), PARAMETER.findall(found[2]), found[3]
            self.functions[name] = parameters, [line.strip() for line in body.split("\n")]
        self.changes: dict[str, set[int]] = defaultdict(set)
        """The parameters that are changed in place, for each function."""
        self.returns: dict[str, set[Source]] = defaultdict(set)
        """The possible origins of the result, for each function."""
        self.found: set[str] = set()

    def sources(self, name: str) -> dict[str, set[Source]]:
        """The possible origins of each value in a function, unless it's tested for other owners."""
        parameters, lines = self.functions[name]
        tested = {found[1] for line in lines if (found := ALONE.search(line))}
        slots = {found[1] for line in lines if (found := SLOT.match(line))}
        known: dict[str, set[Source]] = defaultdict(set)
        for at, parameter in enumerate(parameters):
            known[parameter] = {at}
        moves: list[tuple[str, list[str]]] = []
        for line in lines:
            if found := LOAD.match(line):
                if found[2] in slots:
                    moves.append((found[1], [found[2]]))
            elif found := STORE.match(line):
                if found[2] in slots:
                    moves.append((found[2], [found[1]]))
            elif found := CONSTANT.match(line):
                known[found[1]] = {found[2]}
            elif found := CHOICE.match(line):
                moves.append((found[1], re.findall(r"[%\w]+", line)[2:]))
            elif found := POINTER.match(line):
                moves.append((found[1], [found[2]]))
            elif (found := CALL.match(line)) and found[1]:
                given = ARGUMENT.findall(found[3])
                for source in self.returns[found[2].strip('"')]:
                    if isinstance(source, str):
                        known[found[1]].add(source)
                    elif source < len(given):
                        moves.append((found[1], [given[source]]))
        changed = True
        while changed:
            changed = False
            for to, values in moves:
                new = set().union(*(known.get(value, set()) for value in values)) - known[to]
                if new and to not in tested:
                    known[to] |= new
                    changed = True
        return known

    def look(self, name: str) -> bool:
        """Analyse one function, and return whether there are new results."""
        known = self.sources(name)
        fields: dict[str, str] = {}
        changes: set[Source] = set()
        returns: set[Source] = set()
        for line in self.functions[name][1]:
            if found := FIELD.match(line):
                fields[found[1]] = found[2]
            elif found := STORE.match(line):
                changes |= known.get(fields.get(found[2], ""), set())
            elif found := RETURN.match(line):
                returns |= known.get(found[1], set())
            elif found := CALL.match(line):
                given = ARGUMENT.findall(found[3])
                for at in self.changes[found[2].strip('"')]:
                    if at < len(given):
                        changes |= known.get(given[at], set())
        before = len(self.changes[name]), len(self.returns[name]), len(self.found)
        self.changes[name] |= {source for source in changes if isinstance(source, int)}
        self.found |= {source for source in changes if isinstance(source, str)}
        self.returns[name] |= returns
        return before != (len(self.changes[name]), len(self.returns[name]), len(self.found))


def look_through(path: str) -> tuple[int, list[str]]:
    """The number of constants in a program, and the functions with a constant that is changed."""
    text = Path(path).read_text()
    program = Program(text)
    while any([program.look(name) for name in program.functions]):
        pass
    names = {re.sub(r"\$mv_\w+", "", name) for name in program.found}
    return len(GLOBAL.findall(text)), sorted(names.difference(ELSEWHERE))


if __name__ == "__main__":
    paths = sys.argv[1:]
    with ProcessPoolExecutor(8) as several:
        results = list(several.map(look_through, paths))
    for path, (constants, names) in zip(paths, results):
        good, bad = f"no write to any of the {constants} constants", f"a write to a constant from {', '.join(names)}"
        print(f"FAIL {Path(path).stem}: {bad}" if names else f"ok   {Path(path).stem}: {good}")
    sys.exit(any(names for _, names in results))
