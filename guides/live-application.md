# A live application

A live page stays connected to the server. When somebody presses a button, the
browser tells the server, and the server sends back what has changed on the page.
It can also tell every other page that shows the same thing.

```sh
maratus new lunch --live
cd lunch
maratus dev
```

Open `http://localhost:4000` in two windows, and vote in one of them.
`src/poll.cinch` is the page, `src/site.cinch` says what's at which address, and
`src/main.cinch` starts the program. If you haven't written any Cinch yet,
[Cinch for web developers](cinch.md) has what you need for this guide.

## A page that everybody can add to

This version of the page also has a form:

```cinch title="src/poll.cinch"
-- A poll that everybody can add to. Everybody who has the page open sees each change as it
-- comes in.
import effect/stm (STM, atomically, tvar-modify, tvar-read-io)
import text/scan as scan

import maratus/html
import syntax maratus/html as html
import maratus/live (Event, Failure, Page, Step, View, field, page, stay, tell, view)

export Choice, choices, poll, vote

data Choice = { name: String, votes: Nat }

choices: List Choice
choices = map (\name -> Choice { name, votes = 0 }) ["Soup", "Salad", "Sandwich"]

-- | What one page shows. Everybody shares the choices, and the rest belongs to this page.
data Poll = {
  choices: List Choice,
  -- | What's in the field for a new choice, and what's wrong with it.
  typed: String,
  problem: String,
}

poll: TVar (List Choice) -> Page
poll votes = page (View
  { ..view "What's for lunch?" (\_ -> Ok (Poll { choices = tvar-read-io votes, typed = "", problem = "" })) show-poll
  , topics = \_ -> ["votes"]
  , news = \_ now -> Ok (Poll { ..now, choices = tvar-read-io votes })
  , event = on-event votes
  })

on-event: TVar (List Choice) -> Event -> Poll -> [IO, STM] Result Failure (Step Poll)
on-event votes event now = case (event.name, field "name" event) of
  ("vote", Some name) -> do
    atomically (tvar-modify votes (vote name))
    tell ["votes"] now
  ("add", Some typed) -> case new-choice (scan/string-strip typed) (tvar-read-io votes) of
    Err problem -> stay (Poll { ..now, typed, problem })
    Ok choice -> do
      atomically (tvar-modify votes (\all -> append all [choice]))
      tell ["votes"] (Poll { ..now, typed = "", problem = "" })
  _ -> stay now

vote: String -> List Choice -> List Choice
vote name all = map (\one -> if one.name == name then Choice { ..one, votes = one.votes + 1 } else one) all

new-choice: (name: String) -> List Choice -> Result String Choice
new-choice name all = case () of
  _ | name == "" -> Err "Say what it's called."
  _ | any (\one -> one.name == name) all -> Err "This is there already."
  _ -> Ok (Choice { name, votes = 0 })

show-poll: Poll -> Html
show-poll now = html!{
  <main>
    <h1>What's for lunch?</h1>
    <ul role="list">
      @for one in {now.choices} {
        <li phx-key={one.name}>
          <button phx-click="vote" phx-value-name={one.name}>{one.name}</button>
          <output phx-hook="count">{one.votes}</output>
        </li>
      }
    </ul>
    <form phx-submit="add">
      <label>Something else <input name="name" value={now.typed} aria-describedby="problem"
        aria-invalid={now.problem /= ""}></label>
      <p id="problem" role="status">{now.problem}</p>
      <button>Add</button>
    </form>
  </main>
}
```

After you save it, `maratus dev` compiles the program again, which takes about 6
seconds, and the open pages connect to the new one.

## The parts of a view

Each open page has a state of its own, here a `Poll`. A `View` says what happens
to it:

| Field | When it runs |
| --- | --- |
| `start` | when somebody opens the page. It gives the first state |
| `event` | when somebody does something. It gives the next state |
| `news` | when there are messages for this page. It gives the next state |
| `topics` | after each change, for the messages that this page wants |
| `title` and `show` | after each change |

`view` makes one from a title, `start` and `show`. It starts again when there's
news, and does nothing after an event. The poll has its own functions for both.

`start` runs twice: for the HTML that answers the request, and again when the
browser connects. So people can read the page before any script runs, and the
server keeps nothing for a browser that never connects.

`event` ends with one of these:

- `stay now` goes on with this state
- `tell ["votes"] now` also sends a message to the pages that follow this topic
- `go "/results" now` sends the browser to another address

A message only says that something has changed, and each page then reads what it
shows again. So a page never gets something that its reader may not see. The page
that sends a message gets it too if it follows the topic, so `on-event` doesn't
have to read the votes again. If you forget to send one, the program still
compiles, and pages show something old. `explore` finds that, as
[Testing](testing.md) explains.

The server does one thing at a time. Nothing else happens between reading the
choices and adding one, so two people can't add the same choice. It also means
that everybody waits for a slow function.

## Markup

`html!` contains HTML. Expressions in braces are Cinch:

| Syntax | Meaning |
| --- | --- |
| `{value}` | a string, a number, `Html` such as other markup or rendered Markdown, or a list of `Html`. `None` adds nothing |
| `name={value}` | an attribute whose value is a string or a number. `True` writes the attribute without a value. `False` and `None` omit it |
| `{attributes}` in a tag | several attributes, as a `List HtmlAttr` |
| `@if {test} { … } @else { … }` | one of two parts. `@else` is optional |
| `@for item in {list} { … }` | the same part for each item of a list |

Strings from expressions are escaped. The rest is HTML already, so write `&amp;`
for an ampersand. White space is preserved, except for a line break and its
indentation at the start or the end of an element or of braces. At the start of
an `@for`, they separate the items instead.

The browser gets the whole page when it connects, and after that only what's
different. This is all that the server sends if somebody adds a choice that's
there already:

```json
{"answer":[[673,76,"<input name=\"name\" value=\"Pizza\" aria-describedby=\"problem\" aria-invalid=\"true\">"],[798,0,"This is there already."]]}
```

Each part says at which character something changes, how many characters go, and
what comes there instead.

In a list, `phx-key` says which row is which. Without it, a text that somebody
has typed in the first row ends up in a row that's added above it, and ticks are
lost.

## Events

An attribute names what the server should hear about:

| Attribute | When the server hears about it |
| --- | --- |
| `phx-click` | when somebody clicks on the element |
| `phx-submit` | when somebody sends the form |
| `phx-change` | when a field of the form changes. With `phx-debounce="300"` it waits until nobody has typed for 300 ms, or until they leave the field |
| `phx-focus`, `phx-blur` | when somebody comes to a field, or leaves it |
| `phx-keydown`, `phx-window-keydown` | when somebody presses a key in the element, or anywhere |

`event.name` is what the attribute says. `field "name" event` is the field of the
form with this name, or the attribute `phx-value-name`, and `event.fields` has
all of them. There's also `_target` with the name of the field that somebody has
changed, come to or left, and for the two about keys, `key`. A browser can send
any event, whether or not the page has a button for it, so `event` checks what
somebody may do.

A button with `phx-disable-with="Adding…"` shows this text until the server has
answered, and does nothing meanwhile if somebody presses it again.

The name of an event is a text, so the compiler doesn't notice a wrong one. A
[story](testing.md) with a click on the button does.

## Forms

The state of the poll has the text in the field and what's wrong with it. After
a choice that's there already, the text stays and the problem is shown below the
field. After a new choice, both are empty. In a form with more fields, each has
a text and a problem of its own.

A field keeps what somebody has put in it until the server has answered an event
with it, and then it shows its `value`. That can be the same text without the
spaces around it. While somebody types, it only changes once they've left the
field or sent the form. In a form without a `phx-change`, the fields keep their
content until the form is sent, or until the server gives them another value
than before. An `<input>` without a `value` always keeps its content.

An event about a form has the texts of all its fields. If others can change what's
in the form too, some of these can be older than what the server has. So there's
a `_target` for each field with a change that the server hasn't answered yet, and
`field "_target" event` is the newest of them.

`phx-debounce`, `phx-focus` and `phx-blur` can be on the form as well, and are for
all of its fields then. With `phx-unsaved="yes"` on the form, the browser asks
before somebody leaves the page. Write `"no"` once nothing in it is new.

After the answer to `phx-submit`, the focus goes to the field in the form with
`autofocus`, such as the first one with a problem.

A hidden field can say something about the one beside it, such as which version
of a text somebody has changed. It stays as it is until the server has answered
the change in the field. In
[maratus/resource/form](../src/maratus/resource/form.cinch), that shows whether
two people have changed the same text.

On a slow connection, people can fill in fields before the page's script has
arrived. The page sends those changes once it's connected. After a reload, and
when somebody comes back to the page, it shows what the server has.

If the connection breaks, the server drops the state of the page, and `start`
makes a new one when the browser connects again. The page then sends each form
with a `phx-change` in which somebody has changed something, and `event` gets
that like any other change. Fields that nobody has changed show the new state.
Somebody who's typing stays in their field, also if it's one that `start` leaves
out and that only comes back with the answer to its form.

What isn't in a field starts from the beginning, such as which part of a page is
open. If it should last, put it in the address or in a database.

## When something fails

`start`, `event` and `news` can end with a failure, such as the one of a database
that doesn't answer. `<-?` ends them at the first step that fails:

```cinch
        _ <-? run db (vote-for id)
        tell ["votes"] now
```

After a failed event, everything on the page stays as it was, with what somebody
has put in its fields. Until the next event, the page also says what's wrong, and
the log has the details. So you only write code for a failure if you have
something better to say about it.

Your own checks can end with one of these:

| Failure | After an event | When somebody opens the page |
| --- | --- | --- |
| `Rejected "The poll is closed."` | the page says so | the browser gets this text with the status 403 |
| `Forbidden` | the page says "You can't do this." | the status is 403 |
| `NotFound` | the page says "This isn't here any more." | the status is 404 |
| `Elsewhere "/sign-in"` | the browser goes there | the browser goes there |

After news that end with one of them, the browser loads the page again. After any
other failure, the page says that it may be out of date, and the server tries
again every few seconds.

What the page says is in a `<p class="alert" role="alert">` after everything else,
and `theme.css` keeps that at the bottom of the window. There's also one when the
connection has been gone for two seconds.

## Addresses

`answer` gets each request and gives an `Answer`. In this version of
`src/site.cinch`, the pages also load a script, which the next section is about:

```cinch title="src/site.cinch"
-- What's at which address, and what's around every page. Files in `public` have addresses such
-- as `/app.css`.
import effect/stm (STM)
import text/http as http
import text/http (WireRequest)

import maratus/html
import syntax maratus/html as html
import maratus/serve (Answer, Live)
import maratus/serve/folder (from-folder)

import poll (Choice, poll)

export answer

answer: TVar (List Choice) -> WireRequest -> [IO, STM] Answer
answer votes request = case http/req-path request of
  "/" -> Live (poll votes) layout
  _ -> from-folder "public" request

-- | The first script connects the page. Any others go after it.
layout: (title: String) -> Html -> Html
layout title content = html!{
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{title}</title>
      <link rel="icon" href="data:,">
      <link rel="stylesheet" href="/_maratus/theme.css">
      <link rel="stylesheet" href="/app.css">
      <script defer src="/_maratus/live.js"></script>
      <script defer src="/app.js"></script>
    </head>
    <body>{content}</body>
  </html>
}
```

| Answer | What the browser gets |
| --- | --- |
| `Live PAGE LAYOUT` | a live page |
| `Reply RESPONSE` | anything else, such as `html-response 200 page` or `redirect "/"` |
| `Telling MESSAGES RESPONSE` | the same, and open pages get the messages |
| `News TOPICS` | the messages themselves, for an `EventSource` |
| `FromFile NAME RESPONSE` | the response with this file as its body, or the part of it that the browser asks for |

`from-folder` gives an `Answer` as well, and downloads can have any size. While
`maratus dev` runs, a page loads again when you change a file in `public`.

People can read a live page without JavaScript, but its buttons don't work then.
Links do, and so do forms with a `method` and an `action`, which arrive at
`answer` like every request. `posted (poll votes) "add" layout request` answers
such a form as the open page answers the event `add`. The server only takes a form
from its own pages.

## What belongs to the browser

A hook is a script for one element. An element with `phx-hook="count"` gets this
one:

```js title="public/app.js"
// What this application does in the browser itself.
globalThis.maratusHooks = {
  // Marks a number for a moment when it changes.
  count: {
    mounted() {
      this.last = this.el.textContent;
    },
    updated() {
      if (this.el.textContent === this.last) return;
      this.last = this.el.textContent;
      this.el.animate([{ background: "gold", color: "black" }, {}], 800);
    },
  },
};
```

`mounted` runs when the element appears, `beforeUpdate` and `updated` around each
change on the page, and `destroyed` when the element goes. `disconnected` and
`reconnected` are about the connection. In all of them, `this.el` is the element,
and `this.pushEvent("vote", { name: "Soup" })` sends an event.

An attribute that a script has set stays until the server changes that one, and
so does a `<details>` that somebody has opened. But a map, an editor or a player
makes elements of its own, and those would go with the next change. The page
leaves an element with `phx-update="ignore"` as it is:

```html
    <div id="own" phx-update="ignore"><input id="mine"></div>
```

## Who somebody is

When a page connects, the server calls `answer` again, with the address and the
cookies. So `answer` can look up who somebody is and pass that to the page. If
somebody else has signed in with the same browser since the page was opened, it
reloads when it connects.

[Accounts](accounts.md) has passkeys, passwords and sessions, which need a
database. An application with its own way to sign in answers
`Live (refused (Elsewhere "/sign-in")) layout` for everybody else, which sends the
browser there.

## Put it on a server

```sh
maratus build --release
```

This makes the program `build/release/lunch`. It runs on Linux with the same C
library as yours or a newer one, and takes `public` from the folder that you
start it in:

```sh skip
build/release/lunch serve --port 4000
```

It only answers the computer that it runs on, unless you add `--everywhere`. It
speaks plain HTTP, so put it behind a proxy with TLS that passes on the `Host`
header, such as [Caddy](accounts.md#on-a-server). A mistake in the program that
ends it, such as recursion that's too deep, ends it for everybody. So let something
start it again, such as systemd with `Restart=always`.

`app` in `src/main.cinch` makes an `App`, and these fields of it matter on a
server:

- `limits` says how much a browser may send. `usual-limits` allows 10 MB in a
  request with files, 1 MB in an event or another form, and 400 events in ten
  seconds, and drops a browser that takes nothing of an answer for a minute
- `origins` names other sites whose pages may send forms or connect
- `cookie` is the name of the cookie that says who somebody is, usually `session`

This poll has its votes in memory, so they're gone when the program ends. With a
[database](databases.md) they stay.
