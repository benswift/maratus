# Testing

Every file in `tests` is a separate program. Run all of them with
`maratus test`, or only `tests/poll.cinch` with `maratus test poll`.

The examples in this guide are for the poll from [A live
application](live-application.md).

## Stories

A story is a sequence of steps and checks, written from the point of view of the
people who use the site:

```cinch title="tests/poll.cinch"
-- Run this with `maratus test`.
import effect/stm (STM, atomically, tvar-modify, tvar-new-io)

import maratus/testing (suite)
import maratus/testing/explore (Exploration, explore, usual)
import maratus/testing/story (
  answers, click, disconnect, enter, fill, meanwhile, person, reads, reconnect, sees, story,
  up-to-date, visit, within
)

import poll (choices, vote)
import site (answer)

main: [IO, STM] Int
main = do
  votes <- tvar-new-io choices
  lunch <- story "everybody sees a vote" (answer votes)
    [person "Vera" [visit "/"]
    , person "Edda" [visit "/", click "Salad"]
    , person "Vera" [reads "output" ["0", "1", "0"]]
    ]
  others <- tvar-new-io choices
  pizza <- story "everybody can add something, but only once" (answer others)
    [person "Vera" [visit "/"]
    , person "Edda" [visit "/", fill "Something else" "Pizza", enter]
    , person "Vera" [click "Pizza", fill "Something else" "Pizza", enter, sees "This is already on the list."]
    , person "Vera" [reads "input" ["Pizza"]]
    , person "Edda" [reads "input" [""], reads "output" ["0", "0", "0", "1"]]
    ]
  soup <- tvar-new-io choices
  both <- story "two votes at the same moment both count" (answer soup)
    [person "Vera" [visit "/"]
    , meanwhile "Edda votes" (\_ -> do
        atomically (tvar-modify soup (vote "Soup"))
        [])
    , person "Vera" [click "Soup", reads "output" ["2", "0", "0"]]
    ]
  let plan = Exploration { ..usual
        , steps = [fill "Something else" "Pizza", disconnect, reconnect]
        , always = [answers 200, within "ul" [up-to-date]]
        , longest = 3 }
  anything <- explore "every list is up to date" plan (\run -> do
    new <- tvar-new-io choices
    run (answer new))
  suite [lunch, pizza, both, anything]
```

```sh
maratus test
```

```text
ok      everybody sees a vote
ok      everybody can add something, but only once
ok      two votes at the same moment both count
ok      every list is up to date (all 351 states up to 3 steps)
4 passed
```

Each person has separate cookies and one open page. Links, buttons and fields
are identified by their visible labels. Live pages stay connected during a
story, so they're updated when somebody else does something. Stories are run
inside the test program, without a server or a browser, and take only a few
milliseconds each.

Use `meanwhile` for a change that wasn't made on any of the pages. The result of
the function is the list of messages for the open pages. In this example the
list is empty, so Edda's vote isn't displayed yet when Vera clicks, as if both
had clicked at the same moment.

| Step | Use it to |
| --- | --- |
| `visit "/"` | open an address |
| `click "Add"` | click a link or a button |
| `click-nth "Edit" 2` | click the second one with this label |
| `fill "Name" "Ada"`, `choose "Role" "Editor"`, `tick "Draft"`, `untick "Draft"` | change the field with this label |
| `enter` | press Enter in the field that was filled in last |
| `reload` | reload the page |
| `disconnect`, `reconnect` | close the connection of a live page, or open a new one |
| `meanwhile "Edda votes" (\_ -> …)` | run a function, and send the messages that are returned |
| `sees "words"`, `sees-no "words"` | check that this text is on the page, or that it isn't |
| `reads "li" ["Soup", "Salad"]` | check that the elements that match a CSS selector have exactly these texts, in this order. For fields, the values are compared |
| `at "/people/"`, `titled "People"`, `answers 404` | check the address, the title or the status |
| `within "nav" [STEPS]`, `beside "Ada" [STEPS]` | perform the steps in one part of the page, or in the row with this text |

The second argument of `story` is the function for answering requests. For a
test of a single page, create this function with `only`.

## Exploring every order

A story is only a test of a sequence that somebody has thought of. With
`explore`, the possible steps are tried in every order, up to a maximum length,
and the pages are checked after each step. With the settings in `usual`, two
people open the page at `/`, click everything on it, lose their connection and
reconnect.

With the check `up-to-date`, each open page is compared with the one that the
same person would get by reloading it. In this test only the list is compared,
because the input in the form can be different on each page.

For an example of a failure, change the page so that the votes are read in the
event itself, and no message is sent:

```sh fails
perl -pi -e 's/tell \["votes"\] now/stay (Poll { ..now, choices = tvar-read-io votes })/' src/poll.cinch
maratus test
```

```text
FAILED  every list is up to date

  Vera  visit "/"
  Edda  visit "/"
  Vera  click "Soup"
  Edda  within "ul" up-to-date   <- a new page has "- [Soup] 1" where this one has "- [Soup] 0"
```

The shortest sequences are tried first, so every step in this output is
necessary. Revert the change:

```sh
perl -pi -e 's/stay \(Poll \{ ..now, choices = tvar-read-io votes \}\)/tell ["votes"] now/' src/poll.cinch
```

These are the fields of an `Exploration`, with a default for each of them in
`usual`:

| Field | Meaning |
| --- | --- |
| `people` | the people, and the first steps of each of them |
| `steps` | the steps that any of them can perform next, besides clicking |
| `clicks` | whether every link and button is clicked |
| `always` | the checks after each step |
| `longest` | the maximum length of a sequence |
| `most` | the maximum number of states. If there are more, this is mentioned in the result, as in `the first 1000 states up to 4 steps` |

The test also fails if a step or a check was never possible, unless the search
ended at `most`.

Two sequences lead to the same state if the HTML of everybody's page is the same
afterwards, and would also be the same after a reload.

## Unit tests

The argument of `suite` is a list of tests. A test consists of a name and a list
of checks from Cinch's module `effect/test`:

```cinch
      in suite
        [ ("the front page links to the latest articles", [assert "a link" (links-from "/")])
        , ("a tag has a page with its articles", [assert "a link" (links-from "/tags/open-source/")])
        ]
```

## Databases

With `on-sqlite`, tests are run against a new database in memory. The same
database is used for all tests in the function, so the rows from an earlier
story are still there in the next one. For another new database, call
`on-sqlite` again. With `explore-data`, there is a new database for each
sequence of steps:

```cinch
  stories <- on-sqlite migrations (\db -> do
    lunch <- story "everybody sees a vote" (answer db)
```

Both functions are in
[maratus/testing/sqlite](../src/maratus/testing/sqlite.cinch). For PostgreSQL,
use `on-postgres` and the `explore-data` in
[maratus/testing/postgres](../src/maratus/testing/postgres.cinch). The server
for these tests is started by `maratus test`.

## Browser tests

Scripts and styles aren't part of a story. Neither are the checks before the
call of `answer`, such as those for the size of a request and the origin of a
form. To test them, start the application and open it in a browser. With
`maratus serve --port 0`, any free port is used, and the address is printed once
the server is ready.

## Release builds

Cinch is still in early development, and some compiler bugs only affect
optimised programs. With `maratus test --release`, the tests are compiled in the
same way as an application with `maratus build --release`. This takes about
twice as long.

One of these bugs is a crash without a useful message, in a loop where a record
is updated and the initial record consists only of constants ([issue
426](https://github.com/iand675/cinch/issues/426)). As a workaround, create the
initial record in a function that isn't inlined and has one of the fields as a
parameter. This example is from the highlighter for code blocks:

```cinch
#[inline(never)]
initial: (depth: Nat) -> State
initial depth = State { found = [], last = Nothing, first = True, depth, binds = False, bindings = None, heredoc = None }
```

The LLVM code of a program is in `build/release/work/program.ll` after a release
build, and that of a test in `build/tests/NAME.work/program.ll`. Use
[constants.py](../tools/constants.py) to list the functions in such a file where
a record like this is passed on.

## Model checking

With `explore`, the actual program is tested, up to a number of steps. A
`machine` in Cinch is a model of a program, and every state of the model is
checked during compilation. Use a model for rules with many cases and no pages,
such as the handling of messages when connections are opened and closed. Write
`#[critical]` above the `machine`. Without it, only the first 4,096 states are
checked, or the number in `max_states`, and there is no warning if there are
more. The protocol between the pages and the server of Maratus is modelled in
[connection.cinch](../tests/programs/connection.cinch).
