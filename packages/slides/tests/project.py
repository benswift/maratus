"""A site with slides for the tests, with the changes from the guide."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

COMMAND = str(Path(sys.argv[1]).resolve())
failures = 0


def check(name: str, ok: object, more: object = "") -> None:
    global failures
    failures += not ok
    print(("ok   " if ok else "FAIL ") + name, "" if ok else more, flush=True)


def finish() -> None:
    print(f"{failures} FAILED" if failures else "all passed")
    sys.exit(1 if failures else 0)


def write(file: Path, text: str) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text, encoding="utf-8")


def run(folder: Path, *words: str, **settings: str) -> tuple[int, str]:
    done = subprocess.run(
        [COMMAND, *words],
        cwd=folder,
        env=os.environ | settings,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=600,
        check=False,
    )
    return done.returncode, done.stdout


CHANGES = {
    "package.toml": (
        ('"benswift/maratus" = "0.1.0"\n', '"benswift/maratus" = "0.1.0"\n"benswift/maratus-slides" = "0.1.0"\n'),
        ('site = "src/main.cinch"\n', 'site = "src/main.cinch"\nwatches = ["talks"]\n'),
    ),
    "src/main.cinch": (
        ("(Articles, articles)\n", "(Articles, articles, together)\n"),
        ("(pages)\n", "(pages)\n\nimport slides (decks)\n"),
        (
            'content setting = articles setting "content"\n',
            """content setting = do
  texts <- articles setting "content"
  talks <- decks setting "talks" "AT"
  together [texts, talks]
""",
        ),
    ),
}


def new_site(home: Path, name: str, at: str) -> Path:
    """A site with the slides from `talks` at this address."""
    code, said = run(home, "new", name, "--code")
    assert code == 0, said
    for file, changes in CHANGES.items():
        text = (home / name / file).read_text(encoding="utf-8")
        for old, new in changes:
            assert text.count(old) == 1, (file, old)
            text = text.replace(old, new.replace("AT", at))
        write(home / name / file, text)
    return home / name
