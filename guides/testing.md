# Testing

Each file in `tests` is a program. `maratus test` compiles and runs all of them,
and `maratus test poll` only runs `tests/poll.cinch`.

This guide continues with the poll from [A live
application](live-application.md).

## Stories

A story describes what people do on a site and what they see:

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
    , person "Vera" [click "Pizza", fill "Something else" "Pizza", enter, sees "This is there already."]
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
ok      every list is up to date (all 366 states up to 3 steps)
4 passed
```

Each person has their own cookies and one open page. Links, buttons and fields
are identified by their visible labels. A live page stays connected, so it
updates when somebody else does something. Stories run inside the test program
without a server or a browser, so each one takes only a few milliseconds.

`meanwhile` performs a change that doesn't come from anybody's page. Its
function returns the messages for the open pages. In this example it returns
none, so Vera clicks on a page that doesn't show Edda's vote yet, as if both had
clicked at the same moment.

| Step | Effect |
| --- | --- |
| `visit "/"` | opens an address |
| `click "Add"` | clicks a link or a button |
| `click-nth "Edit" 2` | clicks the second one with this label |
| `fill "Name" "Ada"`, `choose "Role" "Editor"`, `tick "Draft"`, `untick "Draft"` | changes the field with this label |
| `enter` | presses Enter in the field that was filled in last |
| `reload` | reloads the page |
| `disconnect`, `reconnect` | closes the connection of a live page, or opens a new one |
| `meanwhile "Edda votes" (\_ -> …)` | runs a function, and sends the messages that it returns |
| `sees "words"`, `sees-no "words"` | checks that the page contains this text, or that it doesn't |
| `reads "li" ["Soup", "Salad"]` | checks that the elements that match a CSS selector have exactly these texts, in this order. For fields, it checks their values |
| `at "/people/"`, `titled "People"`, `answers 404` | checks the address, the title or the status |
| `within "nav" [STEPS]`, `beside "Ada" [STEPS]` | performs the steps in one part of the page, or in the row that contains this text |

The second argument of `story` is the function that answers requests. For a test
of a single page, `only` creates such a function.

## Exploring every order

A story only tests a sequence that somebody has thought of. `explore` performs
the possible steps in every order, up to a number of steps, and checks the pages
after each one. With the settings in `usual`, two people open the page at `/`,
click everything on it, lose their connection and reconnect.

The check `up-to-date` compares an open page with the one that the same person
would get by reloading it. In this test it only compares the list, because the
input in the form belongs to each page.

To see it detect an error, change the page so that it reads the votes itself
after a vote and sends no message:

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

`explore` tries the shortest sequences first, so each step in this output is
necessary.

```sh
perl -pi -e 's/stay \(Poll \{ ..now, choices = tvar-read-io votes \}\)/tell ["votes"] now/' src/poll.cinch
```

An `Exploration` has these fields, and `usual` contains a default for each:

| Field | Meaning |
| --- | --- |
| `people` | the people, and the first steps of each one |
| `steps` | the steps that any of them can perform next, besides clicking |
| `clicks` | whether they click every link and button |
| `always` | the checks after each step |
| `longest` | the maximum length of a sequence |
| `most` | the maximum number of states. If there are more, the result says so, as in `the first 1000 states up to 4 steps` |

A step or a check that is never possible fails the test, unless the search has
stopped at `most`.

Two sequences lead to the same state if everybody's page has the same HTML
afterwards, and would also have the same HTML after a reload.

## Unit tests

`suite` accepts any list of tests. A test is a name with a list of checks from
Cinch's module `effect/test`:

```cinch
  suite
    [("a tag has a page", [assert-eq "its address" "/tags/open-source/" (tag-address "Open source")])
```

## Databases

`on-sqlite` creates one new database in memory for all tests in its function, so
a story sees the rows that earlier stories have added. For a fresh database,
call `on-sqlite` again. `explore-data` creates a new database for each sequence
of steps:

```cinch
  stories <- on-sqlite migrations (\db -> do
    lunch <- story "everybody sees a vote" (answer db)
```

Both functions are in
[maratus/testing/sqlite](../src/maratus/testing/sqlite.cinch). For a project
with PostgreSQL, `on-postgres` and another version of `explore-data` are in
[maratus/testing/postgres](../src/maratus/testing/postgres.cinch), and
`maratus test` starts a server for them.

## Browser tests

Stories don't run scripts or apply styles. They also skip what the server checks
before it calls `answer`, such as the size of a request and the origin of a
form. Testing these requires a server and a browser. `maratus serve --port 0`
listens on any free port, and prints its address once it's ready.

## Release builds

Cinch is young, and some compiler bugs only appear in optimised programs.
`maratus test --release` compiles the tests in the same way as
`maratus build --release`, which takes about twice as long.

One of these bugs crashes the program without a useful message. It affects a
loop that updates a record if the initial record consists only of constants
([issue 426](https://github.com/iand675/cinch/issues/426)). To avoid it, create
the initial record in a function that isn't inlined and takes one of the fields
as a parameter. `maratus slides check` does this for its counts:

```cinch
#[inline(never)]
none-seen: (decks: Nat) -> Seen
none-seen decks = Seen { decks, slides = 0, wrong = 0, unseen = 0 }
```

The compiler leaves the generated LLVM code of a program in
`build/release/work/program.ll`, and that of a test in
`build/tests/NAME.work/program.ll`. [constants.py](../tools/constants.py) reads
such a file and names the functions that pass on a record like this.

## Model checking

`explore` runs the real program, up to a number of steps. Cinch's `machine`
checks every state of a model while it compiles. A model suits rules that have
many cases and no pages, such as the handling of messages when connections open
and close. Write `#[critical]` above the `machine`. Without it, the compiler
stops after 4,096 states, or after the number in `max_states`, and doesn't
report that there are more.
[connection.cinch](../tests/programs/connection.cinch) is a model of the
protocol between Maratus's pages and server.
