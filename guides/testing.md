# Testing

Each file in `tests` is a program, and `maratus test` compiles and runs all of
them. `maratus test poll` only runs `tests/poll.cinch`.

This guide goes on with the poll from [A live application](live-application.md).

## Stories

A story says what people do on a site, and what they see there:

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

Each person has one page and cookies of their own. Links, buttons and fields go
by the names that people see. A live page stays connected, so it changes when
somebody else does something. All this happens inside the test, without a server
or a browser, so a story only takes a few milliseconds.

`meanwhile` does something that isn't on anybody's page, and its function gives
the messages for the pages. Here there are none, so Vera clicks on a page without
Edda's vote, as if both had clicked at the same moment.

| Step | What it does |
| --- | --- |
| `visit "/"` | goes to an address |
| `click "Add"` | clicks on a link or a button |
| `click-nth "Edit" 2` | clicks on the second one with this name |
| `fill "Name" "Ada"`, `choose "Role" "Editor"`, `tick "Draft"`, `untick "Draft"` | changes the field with this label |
| `enter` | presses Enter in the last field |
| `reload` | loads the page again |
| `disconnect`, `reconnect` | ends the connection of a live page, and makes a new one |
| `meanwhile "Edda votes" (\_ -> …)` | runs a function, and sends the messages that it gives |
| `sees "words"`, `sees-no "words"` | the page has these words, or doesn't |
| `reads "li" ["Soup", "Salad"]` | the elements for a CSS selector have exactly these texts. For a field, that's what's in it |
| `at "/people/"`, `titled "People"`, `answers 404` | the page has this address, title or status |
| `within "nav" [STEPS]`, `beside "Ada" [STEPS]` | does the steps in one part of the page, or in the row with this text |

A story takes the function that answers the requests of a site. `only` makes one
from a single page.

## Every order

Somebody has to think of a story first. `explore` does what people can do in
every order, and looks at the pages after each step. With `usual`, two people
open the page at `/`, click on anything that's there, lose their connection and
get it back.

`up-to-date` compares an open page with the one that people get who come now. In
this poll it only looks at the list, because the text in the form is different on
each page.

To see it find something, let the page read the votes again itself after a vote,
and tell nobody:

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

It tries the shortest ways first, so every step that it shows is needed.

```sh
perl -pi -e 's/stay \(Poll \{ ..now, choices = tvar-read-io votes \}\)/tell ["votes"] now/' src/poll.cinch
```

An `Exploration` has these fields, and `usual` a value for each:

| Field | What it says |
| --- | --- |
| `people` | who's there, and what each of them does first |
| `steps` | what any of them can do next, besides clicking |
| `clicks` | whether they can click on everything that's there |
| `always` | what has to be so after each step |
| `longest` | how many steps there are in a row |
| `most` | how many states to look at. If there are more, the result says so, as in `the first 1000 states up to 4 steps` |

Two orders lead to the same state if the pages look the same afterwards, and also
after loading them again.

## Functions

`suite` takes any list of tests. A test is a name with a list of checks, which
come from Cinch's `effect/test`:

```cinch
  suite
    [("a tag has a page", [assert-eq "its address" "/tags/open-source/" (tag-address "Open source")])
```

## Databases

`on-sqlite` makes one new database in memory for all tests in its function, so a
story finds the rows that the ones before it have added. A second `on-sqlite`
starts with a new database. `explore-data` makes a new one for each order:

```cinch
  stories <- on-sqlite migrations (\db -> do
    lunch <- story "everybody sees a vote" (answer db)
```

Both are in [maratus/testing/sqlite](../src/maratus/testing/sqlite.cinch). For a
project with PostgreSQL, `on-postgres` and another `explore-data` are in
[maratus/testing/postgres](../src/maratus/testing/postgres.cinch), and
`maratus test` starts a server for them.

## In a browser

No script runs in a story, and styles don't count. A story also leaves out what
the server checks before it asks `answer`, such as the size of a request, or
which site a form comes from. For these, a test needs a server and a browser.
`maratus serve --port 0` takes a free port, and writes the address when it's
ready.

## Before a release

Cinch is young, and some of its mistakes only show in optimised programs.
`maratus test --release` compiles the tests like `maratus build --release`
does, which takes twice as long.

One of them crashes a program, and all that `maratus` can say is that it
crashed. This happens to a loop that updates a record, if the record it starts
with was made of constants alone
([issue 426](https://github.com/iand675/cinch/issues/426)). Make that record in
a function that isn't inlined and takes one of the fields. `maratus slides
check` does this for its counts:

```cinch
#[inline(never)]
none-seen: (decks: Nat) -> Seen
none-seen decks = Seen { decks, slides = 0, wrong = 0, unseen = 0 }
```

The compiler leaves a file `program.ll` in `build/release/work`, and for a test
in `build/tests/NAME.work`. [constants.py](../tools/constants.py) reads such a
file and names the functions that pass on a record like this.

## Models

`explore` uses the real program, up to a number of steps. Cinch also has
`machine`, which goes through every state of a model while it compiles. A model
suits rules with many cases and no pages, such as what happens to messages when
connections come and go. Write `#[critical]` above the `machine`. Without it, the
compiler stops after 4,096 states, or as many as `max_states` says, and doesn't
tell you that there are more.
[connection.cinch](../tests/programs/connection.cinch) is the model of how a page
and the server of Maratus talk to each other.
