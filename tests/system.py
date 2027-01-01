#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# ///
"""Test functions for files, other programs and the terminal, and compare the results with Python.

    tests/system.py PROGRAM

PROGRAM is the compiled tests/programs/system.cinch."""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

PROGRAM = str(Path(sys.argv[1]).resolve())
LINUX = sys.platform == "linux"
failures = 0


def check(name: str, ok: object, more: object = "") -> None:
    global failures
    failures += not ok
    print(("ok   " if ok else "FAIL ") + name, "" if ok else more, flush=True)


def run(*words: str | bytes | Path, **options) -> tuple[int, str, str]:
    done = subprocess.run([PROGRAM, *words], capture_output=True, timeout=60, **options)
    return done.returncode, done.stdout.decode(), done.stderr.decode()


def until(what: Callable[[], object], within: float = 10) -> object:
    end = time.monotonic() + within
    while not (found := what()) and time.monotonic() < end:
        time.sleep(0.01)
    return found


def is_there(process: int) -> bool:
    """Whether a process is still running. If it has ended, it can remain in the list of processes
    until the parent process has read the exit status."""
    said = subprocess.run(["ps", "-o", "stat=", "-p", str(process)], capture_output=True, text=True).stdout.strip()
    return said != "" and not said.startswith("Z")


def number_in(file: Path) -> int:
    """Wait for the file with a process ID, and return the ID."""
    until(lambda: file.exists() and file.read_text().endswith("\n"))
    return int(file.read_text())


def expected(folder: bytes, start: bytes = b"", left: int = 64) -> list[tuple[int, int, bytes]]:
    found = []
    for name in sorted(os.listdir(folder)):
        if name.startswith(b".") and name not in (b".well-known", b".nojekyll"):
            continue
        try:
            name.decode()
            about = os.stat(folder + b"/" + name)
        except (OSError, UnicodeDecodeError):
            continue
        if os.path.isdir(folder + b"/" + name):
            if left:
                found += expected(folder + b"/" + name, start + name + b"/", left - 1)
        elif os.path.isfile(folder + b"/" + name):
            found.append((about.st_size, about.st_mtime_ns, start + name))
    return found


def listing(home: Path) -> None:
    tree = home / "tree"
    for name in ("b.md", "a.txt", "a/z.md", "a/B.md", "a/deep/er/x", "ü/ö.md", "with space/a\ttab", ".well-known/x", ".nojekyll", ".hidden", ".git/config", "a/.DS_Store", "é.md", "e.md", "empty.md"):
        (tree / name).parent.mkdir(parents=True, exist_ok=True)
        (tree / name).write_text("" if name.startswith("empty") else name * 7)
    (tree / "nothing").mkdir()
    (home / "elsewhere").mkdir()
    (home / "elsewhere/file.md").write_text("elsewhere")
    (tree / "a link").symlink_to("b.md")
    (tree / "a folder").symlink_to(home / "elsewhere")
    (tree / "broken").symlink_to("nowhere")
    (tree / "a/around").symlink_to("..")
    os.utime(tree / "b.md", ns=(1, 1_000_000_001))
    if LINUX:
        (tree / os.fsdecode(b"not \xff text")).write_text("x")
        os.mkfifo(tree / "pipe")
    status, said, _ = run("below", tree)
    found = [(int(size), int(changed), name.encode()) for size, changed, name in (line.split(" ", 2) for line in said.splitlines())]
    check("the files below a folder, in order", status == 0 and found == expected(os.fsencode(tree)), said[:2000])
    check("the links and other special files below a folder", run("irregular", tree)[1].splitlines() == ["a/around", "a folder", "a link", "broken", *(["pipe"] if LINUX else [])], run("irregular", tree))
    check("a link to a parent folder is only followed to a limited depth", max(name.count(b"/") for _, _, name in found) <= 66)
    many = home / "many"
    many.mkdir()
    for at in range(3000):
        (many / f"{at * 7919 % 3000}.md").touch()
    start = time.monotonic()
    said = run("below", many)[1]
    took = time.monotonic() - start
    check("thousands of files in one folder", [line.split(" ", 2)[2] for line in said.splitlines()] == sorted(os.listdir(many)) and took < 1, f"{took:.2f} s")
    check("there are no files below a file, or below a folder that doesn't exist", run("below", tree / "b.md")[1] == run("below", home / "no")[1] == run("below", "")[1] == "\n")

    small = home / "small"
    small.mkdir()
    (small / "one.md").write_text("one")
    (small / "two.md").write_text("two")
    (small / "sub").mkdir()

    def marks() -> list[str]:
        return run("marks", small, small / "one.md", small / "no")[1].split()

    before = marks()
    check("marks: the same without a change", before == marks() and before[2] == "0" and "0" not in before[:2], before)
    seen = [before[0]]

    def changes(name: str, act: Callable[[], object], file: bool = False) -> None:
        old = marks()
        act()
        new = marks()
        check(f"marks: {name}", new[0] not in seen and (new[1] != old[1]) == file, (old, new))
        seen.append(new[0])

    at = (small / "one.md").stat().st_mtime_ns
    changes("another size", lambda: ((small / "one.md").write_text("ones"), os.utime(small / "one.md", ns=(at, at))), True)
    changes("another time", lambda: os.utime(small / "one.md", ns=(at, at + 1)), True)
    changes("another name", lambda: (small / "two.md").rename(small / "three.md"))
    changes("another folder", lambda: (small / "three.md").rename(small / "sub/three.md"))
    changes("a new file", lambda: (small / "sub/four.md").touch())
    changes("a deleted file", lambda: (small / "sub/three.md").unlink())
    old = marks()
    (small / ".hidden").touch()
    (small / "nothing").mkdir()
    check("marks: hidden files and empty folders are ignored", marks() == old)


def copies(home: Path) -> None:
    for name, content in (("empty", b""), ("small", b"some words\n"), ("whole", os.urandom(65536 * 3)), ("more", os.urandom(65536 * 3 + 17))):
        file = home / name
        file.write_bytes(content)
        os.utime(file, ns=(5, 1_700_000_000_123_456_789))
        to = home / "copies" / name / "of it"
        status, _, _ = run("copy", file, to)
        about = to.stat()
        check(f"copy: {name}", status == 0 and to.read_bytes() == content and about.st_mtime_ns == 1_700_000_000_123_456_789, about)
        plain = home / "plain"
        plain.touch()
        check("copy: the permissions are those of a new file", about.st_mode == plain.stat().st_mode, oct(about.st_mode))
    to = home / "copies/small/of it"
    status, _, _ = run("copy", home / "more", to)
    check("copy: in place of another file", status == 0 and to.read_bytes() == (home / "more").read_bytes())
    for name, source, target in (("no such file", home / "no", to), ("a folder", home / "copies", to), ("onto a folder", home / "small", home / "copies/small")):
        status, _, said = run("copy", source, target)
        check(f"copy: {name}", (status, said) == (1, f"can't copy {source} to {target}\n"), said)
    check("copy: no file is left after a failure", to.read_bytes() == (home / "more").read_bytes() and not list(home.rglob("*.part")))
    (home / "none").mkdir()
    check("an empty folder can be deleted", run("remove-empty", home / "none")[0] == 0 and not (home / "none").exists())
    check("one with content can't", run("remove-empty", home / "copies")[0] == 1 and (home / "copies").exists())


def programs(home: Path) -> None:
    words = ["with space", "", "'\"$HOME\\", "ü", "-n", *map(str, range(400))]
    status, said, _ = run("start", "", "sh", "-c", "printf '%s\\n' \"$@\"", "sh", *words)
    check("start: the arguments arrive unchanged", status == 0 and said == "".join(word + "\n" for word in words), said[:300])
    check("start: in a folder", run("start", home, "pwd")[1] == f"{home.resolve()}\n")
    by_another("printf '#!/bin/sh\\nexit 7\\n' > \"$0\" && chmod +x \"$0\"", home / "script")
    check("start: a program in that folder, and the exit status", run("start", home, "./script")[0] == 7)
    check("start: the standard input is passed on", run("start", "", "cat", input=b"some words")[1] == "some words")
    check("start: ended by a signal", run("start", "", "sh", "-c", "kill -9 $$")[0] == 137)
    check("start: no such program", run("start", "", "no-such-program") == (127, "", "no-such-program: No such file or directory\n"), run("start", "", "no-such-program"))
    check("start: no such folder", run("start", home / "no", "pwd") == (127, "", f"{home / 'no'}: No such file or directory\n"), run("start", home / "no", "pwd"))
    said = run("outputs", home / "logs", "sleep 0.3; echo one", "echo two >&2; exit 2", "sleep 0.1; echo three", "echo four", "kill -9 $$")[1]
    check("several programs in parallel: the output of each", said == "0 one/\n2 two/\n0 three/\n0 four/\n137 \n", said)


# In each of these scripts, the process ID is written to a file. The complete ID is there as soon as
# the file exists, because in some tests, the script is stopped at that moment.
SLOW = 'echo $$ > "$0.new"; mv "$0.new" "$0"; exec sleep 60'
STUBBORN = 'trap "" TERM; echo $$ > "$0.new"; mv "$0.new" "$0"; while :; do sleep 0.05; done'
FAMILY = '(trap "" TERM; echo $(exec sh -c "echo \\$PPID") > "$0.new"; mv "$0.new" "$0"; sleep 60; sleep 60) & wait'


def signals(home: Path) -> None:
    def started(name: str, *words: str, **options) -> tuple[subprocess.Popen, int]:
        file = home / name
        running = subprocess.Popen([PROGRAM, "start", "", "sh", "-c", SLOW, str(file)], start_new_session=True, **options)
        return running, number_in(file)

    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        # In programs that are started with `&` in a shell script, SIGINT is ignored by default.
        running, child = started(number.name, preexec_fn=lambda: signal.signal(signal.SIGINT, signal.SIG_IGN))
        # Only to this process, so that the signal can only be passed on to the child by this
        # process.
        os.kill(running.pid, number)
        status = running.wait(10)
        check(f"{number.name} ends the program and the child process", status == 128 + number and until(lambda: not is_there(child)), status)
    if LINUX:
        running, child = started("killed")
        running.kill()
        running.wait(10)
        check("the child process also ends after a SIGKILL", until(lambda: not is_there(child)))
    running, child = started("nohup", preexec_fn=lambda: signal.signal(signal.SIGHUP, signal.SIG_IGN))
    os.killpg(running.pid, signal.SIGHUP)
    time.sleep(0.3)
    check("after nohup, SIGHUP is ignored", running.poll() is None and is_there(child))
    os.kill(running.pid, signal.SIGTERM)
    check("but SIGTERM does", running.wait(10) == 143 and until(lambda: not is_there(child)))


def stops(home: Path) -> None:
    for name, script, least, most in (("slow", SLOW, 0, 2), ("stubborn", STUBBORN, 2.9, 5)):
        file = home / name
        start = time.monotonic()
        status, said, _ = run("stop", file, "sh", "-c", script, str(file))
        took = time.monotonic() - start
        check(f"stop: a {name} one", (status, said) == (0, "stopped\n") and not is_there(number_in(file)) and least < took < most, f"{said} {took:.1f} s")
    file = home / "family"
    said = run("unless", file, home / "said", "sh", "-c", FAMILY, str(file))[1]
    check("a cancelled program is ended together with all its child processes", said == "gave up\n" and not is_there(number_in(file)), said)
    said = run("beside", home / "said", "sleep", "60")[1]
    check("a program that's cancelled directly after its start, beside another one", said == "still running\n", said)
    said = run("unless", home / "no", home / "said", "sh", "-c", "echo words; echo wrong >&2; exit 3")[1]
    check("a program that isn't cancelled, with the output", said == "3 words\nwrong\n\n", said)


def by_another(command: str, *words: str | Path) -> None:
    """Write a program in a separate process. Otherwise, the file could still be open for writing in
    a child process that is started here at the same time, and then it can't be executed on Linux."""
    subprocess.run(["sh", "-c", command, *words], check=True)


def replaced(home: Path) -> None:
    folder = home / "place"
    folder.mkdir()
    by_another('cp "$0" "$1"', PROGRAM, folder / "program")
    (home / "link").symlink_to(folder / "program")
    ready = home / "replaced"
    running = subprocess.Popen([home / "link", "itself", ready], stdout=subprocess.PIPE, text=True)
    assert running.stdout
    first = running.stdout.readline()
    by_another('cp "$0" "$1"', PROGRAM, folder / "next")
    os.replace(folder / "next", folder / "program")
    ready.touch()
    second = running.stdout.readline()
    running.wait(10)
    check("the path of a program after its file was replaced", first == second == f"{(folder / 'program').resolve()}\n", first + second)


def lines() -> None:
    said = run("log", "one", "one", "one", "two", "one", "one")[2]
    check("a repeated line is counted", said == "one\n(2 more like this)\ntwo\none\n", said)
    said = run("log", "one", "one", "wait", "one")[2]
    check("after ten seconds, it's written again", said == "one\n(1 more like this)\none\n", said)


with tempfile.TemporaryDirectory(prefix="maratus-system-") as place, ThreadPoolExecutor() as pool:
    parts = []
    for test in (listing, copies, programs, signals, stops, replaced):
        home = Path(place) / test.__name__
        home.mkdir()
        parts.append(pool.submit(test, home))
    parts.append(pool.submit(lines))
    for part in parts:
        part.result()
print(f"{failures} FAILED" if failures else "all passed")
sys.exit(1 if failures else 0)
