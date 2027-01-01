"""Test the messages of `maratus check` for errors that are common for people who are new to Cinch.

    python3 tests/messages.py COMMAND

Each case is a small program with one error, and the expected position and message. If a message is
changed in the compiler, it isn't recognised by `maratus/messages` any more.
"""

import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

COMMAND = str(Path(sys.argv[1]).resolve())
MANIFEST = """schema = 2
name = "example/wrong"
version = "0.1.0"

[dependencies]
"benswift/maratus" = "0.1.0"

[maratus]
main = "src/main.cinch"
"""
ACT = "act: Int -> [IO] Int\nact n = n\n\n"
TAKE = "take-text: String -> Int\ntake-text _ = 1\n\n"
SOUP = "data Choice = { name: String, votes: Nat }\n\n"
KIND = "data Kind\n  | One\n  | Two Int\n\n"
SYNTAX = "import syntax maratus/html as html\n\n"
HTML = "import maratus/html\n" + SYNTAX

# The program without `main`, the position of the error, and the message
CASES = {
    # Types, which are the wrong way round in the messages of the compiler
    "an argument": (TAKE + "wrong: Nat -> Int\nwrong n = take-text n\n", "5:21", "this is a Nat, and a String is needed here"),
    "a result": ("wrong: Int -> [IO] String\nwrong n = do\n  let text = \"a\"\n  Some text\n", "4:3", "this is an Option _, and a String is needed here"),
    "a field": (SOUP + TAKE + "wrong: Choice -> Int\nwrong one = take-text one.votes\n", "7:23", "a Nat and a String don't match here"),
    "a field in a lambda": (SOUP + TAKE + "wrong: List Choice -> List Int\nwrong all = map (\\one -> take-text one.votes) all\n", "7:36", "a String and a Nat don't match here"),
    "a list": ("wrong: List Int -> List Nat\nwrong all = all\n", "2:13", "this is a List Int, and a List Nat is needed here"),
    "a missing argument": ("add: Int -> Int -> Int\nadd a b = a + b\n\nwrong: Int -> Int\nwrong n = add n\n", "5:11", "this is a function (Int -> Int), and an Int is needed here. An argument is missing"),
    "a function with a pair": ("add: (Int, Int) -> Int\nadd (a, b) = a + b\n\nwrong: (Int, Int)\nwrong = add\n", "5:9", "this is a function ((Int, Int) -> Int), and (Int, Int) is needed here"),
    "one argument too many": ("add: Int -> Int\nadd a = a\n\nwrong: Int -> Int\nwrong n = add n n\n", "5:17", "this is one argument too many, or a bracket is missing. The expression before it is an Int"),
    "any type": ("wrong: a -> String\nwrong n = n\n", "2:11", "this is `a`, which stands for any type, and a String is needed here"),
    "a number for a text": (TAKE + "wrong: Int\nwrong = take-text 1\n", "5:19", "this is a number, and a String is needed here"),
    "a calculated field": ("import maratus/data/table (Calculated, Given, give)\n\n" + SOUP + "wrong: Calculated Choice I64 -> Given Choice\nwrong one = give one 2\n", "6:18", "this is a Calculated Choice I64, and a Field _ _ is needed here. No value can be stored in a calculated field"),
    "a calculated field of a table": ("import maratus/data/table (Calculated, Given, give)\n\n" + SOUP + "data Fields = { votes: Calculated Choice I64 }\n\nwrong: Fields -> Given Choice\nwrong choice = give choice.votes 2\n", "8:21", "a Calculated Choice I64 and a Field _ _ don't match here. No value can be stored in a calculated field"),
    "something else than a field": ("import maratus/data/table (Condition, is)\n\n" + SOUP + "wrong: Choice -> Condition Choice\nwrong one = is one 2\n", "6:16", "this is a Choice, and a Field _ _ is needed here"),
    # Records
    "a field that doesn't exist": (SOUP + "wrong: Choice -> Nat\nwrong one = one.vote\n", "4:17", "there's no field vote in a Choice. The fields are name, votes"),
    "a new record with a wrong field": (SOUP + 'wrong: Choice\nwrong = Choice { nam = "a", votes = 1 }\n', "4:18", "there's no field nam. The fields are name, votes"),
    "a new record without a field": (SOUP + 'wrong: Choice\nwrong = Choice { name = "a" }\n', "4:9", "votes is missing here"),
    "a field of an option": (SOUP + "wrong: Option Choice -> Nat\nwrong one = one.votes\n", "4:13", "an Option has no fields. Check first whether it contains a value, as with a `case`"),
    "a name with another meaning": ("wrong: Int -> Int\nwrong n = delete n\n", "2:11", "this is a function (Map Int _ -> Map Int _), and an Int is needed here. There's another `delete` in maratus/resource"),
    # Effects
    "effects that aren't in the type": (ACT + "wrong: Int -> Int\nwrong n = act n\n", "5:1", "this has the effects [IO], and its type has none"),
    "effects in map": (ACT + "wrong: List Int -> [IO] List Int\nwrong all = map act all\n", "5:17", "this is a function (Int -> [IO] Int), and a function (Int -> _) is needed here. Only functions without effects can be passed to `map`, `filter` and the folds in the library"),
    "a pure function by name": ("use: (Int -> [IO] Int) -> [IO] Int\nuse f = f 1\n\nadd: Int -> Int -> Int\nadd a b = a + b\n\nwrong: Int -> [IO] Int\nwrong n = use (add n)\n", "8:16", "this is a function (Int -> Int), and a function (Int -> [IO] Int) is needed here. Use a lambda, such as \\one -> act one"),
    "a result that isn't used": ("act: Int -> [IO] Result String Int\nact n = Ok n\n\nwrong: Int -> [IO] Int\nwrong n = do\n  act n\n  1\n", "6:3", "this is a Result, and it isn't used. Bind it with `<-?`, or with `<-` and then use a `case`"),
    # Signs
    "a sum of machine words": ("wrong: I64 -> I64\nwrong hour = hour + 1\n", "2:19", "this operator isn't defined for an I64. Use wrapping-add-i64, or an Int or a Nat"),
    "a sum of texts": ('wrong: String -> String\nwrong name = name + "a"\n', "2:19", "strings are joined with `<>`, for which the line `import algebra/semigroup` is required"),
    "texts without the import": ('wrong: String -> String\nwrong name = name <> "a"\n', "2:19", "for `<>`, the line `import algebra/semigroup` is required"),
    "not equal": ("wrong: Int -> Bool\nwrong n = n != 1\n", "2:13", '"not equal" is written /='),
    "values of a type that can't be compared": (KIND + "wrong: Kind -> Bool\nwrong one = one == One\n", "6:17", "values of the type Kind can't be compared yet. Write deriving (Eq) below its declaration"),
    "a list in a test": ('import effect/test (Check, assert-eq)\n\nwrong: List String -> Check\nwrong all = assert-eq "the names" ["a"] all\n', "4:13", 'there\'s no Show instance for a List String in the library. In a test, compare it with `==`: assert "the names" (found == ["a", "b"])'),
    "a difference below zero": ("wrong: Nat -> Nat\nwrong n = n - 1\n", "2:11", "`1 <= n` is required here, and it isn't known whether it's true. Check it before, as in: if 1 <= n then …"),
    # Names
    "a keyword": ("wrong: Int -> Int\nwrong own = own\n", "2:7", "`own` is a keyword, so it can't be used as a name"),
    "a keyword that's bound": (ACT + "wrong: Int -> [IO] Int\nwrong n = do\n  own <- act n\n  own\n", "6:3", "`own` is a keyword, so it can't be used as a name"),
    "a name of the framework": ('wrong: Int\nwrong = edit "a"\n', "2:9", "unknown name edit. It's in maratus/resource, as in: import maratus/resource (edit)"),
    "a name of the library": ("wrong: String -> String\nwrong text = string-strip text\n", "2:14", "unknown name string-strip. It's in text/scan, as in: import text/scan (string-strip)"),
    "a type of the framework": ("wrong: Migrations -> Int\nwrong _ = 1\n", "1:8", "unknown type Migrations. It's in maratus/data, as in: import maratus/data (Migrations)"),
    "a constructor after a letter of two bytes": ('wrong: Int\nwrong = case ("é", Taken 1) of\n  _ -> 1\n', "2:20", "unknown name Taken. It's in maratus/live and maratus/data, as in: import maratus/live (Taken)"),
    "a name with its module": ('wrong: Int\nwrong = string/length "a"\n', "2:9", "unknown name string/length. Write: import data/string as string"),
    "a name that isn't in the module": ("import maratus/data (Step)\n\nwrong: Int\nwrong = 1\n", "1:8", "`maratus/data` has no member `Step` to import (as `Step`). It's in maratus/live, maratus/testing/story and data/producer, as in: import maratus/live (Step)"),
    "a module that doesn't exist": ("import fruit/nowhere\n\nwrong: Int\nwrong = 1\n", "1:1", "there's no module called fruit/nowhere"),
    "a name that doesn't exist": ("wrong: Int\nwrong = nothing-there\n", "2:9", "unknown name nothing-there"),
    # Markup
    "a name in markup": (HTML + "wrong: List String -> Html\nwrong names = html!{\n  <ul>\n    @for name in {names} {\n      <li>{nam}</li>\n    }\n  </ul>\n}\n", "8:12", "unknown name nam"),
    "a type between tags": (HTML + "wrong: Bool -> Html\nwrong is-new = html!{\n  <p>\n    {is-new}\n  </p>\n}\n", "7:5", "this is a Bool. Between tags, an expression can be a String, a Nat, an Int, an I64, Html or a List Html, or an Option of one of them"),
    "a type of an attribute": (HTML + "wrong: List String -> Html\nwrong names = html!{<p id=\"a\" class={names}>b</p>}\n", "5:31", "this is a List String. The value of an attribute can be a String, a Nat, an Int, an I64, a Bool or an Id, or an Option of one of them"),
    "a test in markup": (HTML + "wrong: Option Int -> Html\nwrong n = html!{\n  @if {n} {<b>a</b>}\n}\n", "6:8", "this is an Option Int, and a Bool is needed here"),
    "a string for markup": (HTML + "wrong: String -> Html\nwrong text = text\n", "5:14", "this is a String, and an Html is needed here"),
    "markup without its syntax": ("import maratus/html\n\nwrong: Html\nwrong = html!{<p>a</p>}\n", "4:9", "for markup, the line `import syntax maratus/html as html` is required"),
    "markup with a list of names": ("import maratus/html (Html)\n" + SYNTAX + "wrong: Html\nwrong = html!{<p>a</p>}\n", "5:9", "for markup, the line `import maratus/html` is also required, without a list of names"),
    "markup without its type": (SYNTAX + "wrong: Html\nwrong = html!{<p>a</p>}\n", "3:8", "unknown type Html. It's in maratus/html, as in: import maratus/html"),
    # Forms
    "a missing alternative": (KIND + "wrong: Kind -> Int\nwrong one = case one of\n  One -> 1\n", "6:13", "there's no alternative for Two"),
    "an else below its if": (ACT + "wrong: Int -> [IO] Int\nwrong n = do\n  m <- act n\n  if m == 1 then 1\n  else 2\n", "8:3", "indent `else` further than its `if`"),
    "a function without a type": ("wrong n = n\n", "1:1", "the type of `wrong` is missing on the line above, as in wrong: Int -> String"),
    "a loop": ("wrong: Int -> Int\nwrong n = wrong (n + 1)\n", "2:1", "there's no proof that `wrong` terminates. An argument has to get smaller in each recursive call. If it isn't meant to terminate, write #[diverges] above its type"),
}


def said(place: Path, number: int, program: str) -> str:
    project = place / str(number)
    (project / "src").mkdir(parents=True)
    (project / "package.toml").write_text(MANIFEST)
    # The error is in a module, as in most cases.
    (project / "src/wrong.cinch").write_text(program)
    (project / "src/main.cinch").write_text("import wrong as wrong\n\nmain: Int\nmain = 0\n")
    ran = subprocess.run([COMMAND, "check"], cwd=project, capture_output=True, text=True, timeout=300, check=False)
    return ran.stdout + ran.stderr if ran.returncode == 1 else f"the exit status is {ran.returncode}: {ran.stdout}{ran.stderr}"


failures = 0
with tempfile.TemporaryDirectory(prefix="maratus-messages-") as folder, ThreadPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
    found = {name: pool.submit(said, Path(folder), number, program) for number, (name, (program, _, _)) in enumerate(CASES.items())}
    for name, (_, place, words) in CASES.items():
        text = found[name].result()
        line = f"src/wrong.cinch:{place}: {words}\n"
        if line not in text:
            failures += 1
            print(f"FAIL {name}\n  expected {line}  actual   {text.strip()}")
print(f"{failures} of {len(CASES)} FAILED" if failures else f"all {len(CASES)} messages are correct")
sys.exit(1 if failures else 0)
