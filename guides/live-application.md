# A live application

A live page keeps a WebSocket connection to the server. When somebody clicks a
button, the browser sends an event, the server computes the new state of the
page and sends back the parts of its HTML that differ. The server can also
update every other open page that shows the same data.

```sh
maratus new lunch --live
cd lunch
maratus dev
```

Open `http://localhost:4000` in two windows, and vote in one of them.
`src/poll.cinch` contains the page, `src/site.cinch` the routes and the layout,
and `src/main.cinch` the start of the program. If you're new to Cinch, read
[Cinch for web developers](cinch.md) first.

## Adding a form

This version of the page also has a form for new choices:

```cinch title="src/poll.cinch"
-- A poll that everybody can add choices to. Every open page shows each change as it happens.
import effect/stm (STM, atomically, tvar-modify, tvar-read-io)
import text/scan as scan

import maratus/html
import syntax maratus/html as html
import maratus/live (Event, Failure, Page, Step, View, field, page, stay, tell, view)

export Choice, choices, poll, vote

data Choice = { name: String, votes: Nat }

choices: List Choice
choices = map (\name -> Choice { name, votes = 0 }) ["Soup", "Salad", "Sandwich"]

-- | The state of one open page. The choices are shared, and the other fields belong to the page.
data Poll = {
  choices: List Choice,
  -- | The input for a new choice, and the error message below it.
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

When you save the file, `maratus dev` compiles the program again, which takes
several seconds. The open pages then reconnect to the new version.

## The parts of a view

Every open page has its own state, which is a `Poll` in this example. The fields
of a `View` are functions that create, update and render that state:

| Field | When it's called | Result |
| --- | --- | --- |
| `start` | when somebody opens the page | the initial state |
| `event` | when the browser sends an event | the next state |
| `news` | when messages arrive for the page | the next state |
| `topics` | after each change | the topics that the page subscribes to |
| `title`, `show` | after each change | the title and the HTML |

`view` creates a `View` from a title, `start` and `show`. By default it calls
`start` again when messages arrive, and ignores events. The poll replaces both
of these functions.

`start` runs twice: for the HTML in the response to the request, and again when
the browser connects. People can therefore read the page before any script runs,
and the server keeps no state for a browser that never connects.

`event` returns one of these results:

- `stay now` updates the page to this state
- `tell ["votes"] now` also sends a message to all pages that subscribe to the
  topic
- `go "/results" now` sends the browser to another address

A message only says that something has changed. Each page then reads its data
again, so it never receives data that its reader isn't allowed to see. The page
that sends a message also receives it if it subscribes to the topic, so
`on-event` doesn't read the votes itself. The compiler can't detect a missing
message, which leaves other pages out of date, but a [test that explores every
order of events](testing.md#exploring-every-order) can.

The server handles one event at a time. No other code runs between reading the
choices and adding a new one, so two people can't add the same choice. A slow
function also makes everybody wait.

## Markup

`html!` contains HTML. Expressions in braces are Cinch:

| Syntax | Meaning |
| --- | --- |
| `{value}` | a string, a number, `Html` such as other markup or rendered Markdown, or a list of `Html`. `None` adds nothing |
| `name={value}` | an attribute whose value is a string or a number. `True` writes the attribute without a value. `False` and `None` omit it |
| `{attributes}` in a tag | several attributes, as a `List HtmlAttr` |
| `@if {test} { … } @else { … }` | one of two blocks. `@else` is optional |
| `@for item in {list} { … }` | the block, repeated for each item of the list |

Strings from expressions are escaped. The markup itself is HTML, so write
`&amp;` for an ampersand. White space is preserved, except for a line break and
its indentation at the start or the end of an element or a block. At the start
of an `@for` block, they separate the items instead.

The browser receives the whole page when it connects, and only the differences
after that. This is the server's complete response if somebody adds a choice
that already exists:

```json
{"answer":[[673,76,"<input name=\"name\" value=\"Pizza\" aria-describedby=\"problem\" aria-invalid=\"true\">"],[798,0,"This is there already."]]}
```

Each change consists of its position in the HTML, the number of characters to
remove there, and their replacement. Positions and lengths count UTF-16 code
units, like strings in JavaScript.

In a list, `phx-key` identifies the rows across updates. Without it, what
somebody has typed in the first row moves to a new row that's inserted above it,
and checkboxes lose their state.

## Events

These attributes send an event to the server. Most of them have the same names
as the [bindings of Phoenix
LiveView](https://phoenix-live-view.hexdocs.pm/bindings.html):

| Attribute | When it sends an event |
| --- | --- |
| `phx-click` | when the element is clicked |
| `phx-submit` | when the form is submitted |
| `phx-change` | when a field of the form changes. With `phx-debounce="300"`, after 300 ms without input, or when the field loses focus |
| `phx-focus`, `phx-blur` | when a field receives or loses focus |
| `phx-keydown`, `phx-window-keydown` | when a key is pressed in the element, or anywhere in the window |

`event.name` is the value of the attribute. `field "name" event` returns the
value of the form field with this name, or of the attribute `phx-value-name`.
`event.fields` contains all names and values. `_target` is the name of the field
that has changed, received or lost focus, and `key` is the key of a keyboard
event. A browser can send any event, whether or not the page has a button for
it, so `event` has to check what the person is allowed to do.

A button with `phx-disable-with="Adding…"` displays this text and ignores
further clicks until the server has responded.

Event names are strings, so the compiler doesn't detect a misspelt one. A
[story](testing.md#stories) that clicks the button and checks the result does.

## Forms

The state of the poll contains the input of the field and an error message. If
the choice already exists, the input stays in the field and the error appears
below it. After a new choice, both are empty. A form with more fields has an
input and an error for each of them.

A field keeps what somebody has entered until the server has responded to an
event that contains it. The field then displays its `value`, which can be the
same text without surrounding spaces. While somebody is typing, that update
waits until they leave the field or submit the form. In a form without
`phx-change`, the fields keep their input until the form is submitted, or until
the server sends a different `value` than before. An `<input>` without a `value`
attribute always keeps its input, unless it's a checkbox or a radio button.

An event from a form contains the values of all its fields. If others can change
the same data, some of these values can be older than the server's. The event
therefore has one `_target` for each field with a change that the server hasn't
responded to yet, and `field "_target" event` returns the latest of them.

On the form itself, `phx-debounce`, `phx-focus` and `phx-blur` apply to all of
its fields. With `phx-unsaved="yes"` on the form, the browser asks for
confirmation before somebody leaves the page. Render `"no"` once everything in
it is saved.

After the response to `phx-submit`, the focus moves to the field of this form
that has `autofocus`, such as the first one with an error.

A hidden field can hold data about the field beside it, such as the version of
the text that somebody has edited. It keeps its value until the server has
responded to the change in that field.
[maratus/resource/form](../src/maratus/resource/form.cinch) uses this to detect
that two people have changed the same text.

On a slow connection, people can fill in fields before the script of the page
has loaded. The page sends those changes once it's connected. After a reload, or
when somebody navigates back to the page, the fields contain the server's
values.

If the connection breaks, the server discards the state of the page, and `start`
creates a new one when the browser reconnects. The page then sends every form
with a `phx-change` that somebody has edited, and `event` handles it like any
other change. Fields that nobody has edited display the new state. The focus
stays in the field where somebody is typing, even if `start` omits that field
and it only reappears in the response to its form.

State that isn't in a field is lost with the connection, such as which section
of a page is open. To keep it, put it in the address or in a database.

## Failures

`start`, `event` and `news` can return a failure, for example if a database
doesn't respond. `<-?` returns early with the first one:

```cinch
        _ <-? run db (vote-for id)
        tell ["votes"] now
```

After a failed event, the page keeps its state and the input in its fields, and
displays an error message until the next event. If the database or the program
is at fault, the log contains the details. You only need to handle a failure
yourself if you have a more helpful message.

Your own checks can return one of these failures:

| Failure | After an event | When somebody opens the page |
| --- | --- | --- |
| `Rejected "The poll is closed."` | the page displays this message | the response is this message with status 403 |
| `Forbidden` | the page displays "You can't do this." | the status is 403 |
| `NotFound` | the page displays "This isn't here any more." | the status is 404 |
| `Elsewhere "/sign-in"` | the browser goes to this address | the browser is redirected to this address |

If `news` returns one of these, the browser reloads the page. After any other
failure of `news`, the page says that it may be out of date, and the server
tries again every few seconds.

The page displays these error messages in a `<p class="alert" role="alert">`
after its other content. `theme.css` positions it at the bottom of the window. A
page that has been disconnected for two seconds displays a message there as
well.

## Routes and the layout

`answer` receives every request and returns an `Answer`. In this version of
`src/site.cinch`, the layout also loads a script, which the [next
section](#javascript-hooks) adds:

```cinch title="src/site.cinch"
-- The routes, and the layout around every page. Files in `public` have addresses such as
-- `/app.css`.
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

-- | The first script connects the page. Other scripts go after it.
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

| Answer | Response |
| --- | --- |
| `Live PAGE LAYOUT` | a live page |
| `Reply RESPONSE` | any other response, such as `html-response 200 page` or `redirect "/"` |
| `Telling MESSAGES RESPONSE` | a response, and messages to the open pages |
| `News TOPICS` | a stream of the messages on these topics, for an `EventSource` |
| `FromFile NAME RESPONSE` | a response with this file as its body, or with the range that the browser requests |

`from-folder` also returns an `Answer`. It streams files, so they can have any
size. While `maratus dev` runs, pages reload when you change a file in `public`.

A live page is readable without JavaScript, but its buttons don't work. Links
do, and so do forms with a `method` and an `action`, whose requests go to
`answer`. `posted (poll votes) "add" layout request` handles such a form like
the event `add` of an open page. The server only accepts forms from its own
pages.

## JavaScript hooks

A hook runs JavaScript for one element. This one belongs to elements with
`phx-hook="count"`:

```js title="public/app.js"
// The JavaScript hooks of this application.
globalThis.maratusHooks = {
  // Highlights a number briefly when it changes.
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

`mounted` runs when the element is added, `beforeUpdate` and `updated` run
before and after each update of the page, and `destroyed` runs when the element
is removed. `disconnected` and `reconnected` run when the connection changes. In
all of them, `this.el` is the element, and
`this.pushEvent("vote", { name: "Soup" })` sends an event.

An attribute that the browser or a script has set stays until the server changes
the same attribute. A `<details>` that somebody has opened therefore stays open.
Elements that a script adds, such as those of a map, an editor or a player, are
removed by the next update unless their container has `phx-update="ignore"`,
which excludes it from updates:

```html
    <div id="own" phx-update="ignore"><input id="mine"></div>
```

## Authentication

When a page connects, the server calls `answer` again with the page's address
and the browser's cookies, so `answer` can look up the user and pass it to the
page. If somebody else has signed in with the same browser since the page was
loaded, the page reloads when it connects.

[Accounts](accounts.md) provides passkeys, passwords and sessions, and requires
a database. An application with its own authentication answers
`Live (refused (Elsewhere "/sign-in")) layout` for people who haven't signed in,
which redirects the browser.

## Deployment

```sh
maratus build --release
```

This compiles the program `build/release/lunch`. A program that's compiled on
Linux runs on systems with the same version of the C library or a newer one. It
serves `public` from its working directory:

```sh skip
build/release/lunch serve --port 4000
```

The program only accepts connections from the same machine, unless you add
`--everywhere`. It serves plain HTTP, so run it behind a proxy that provides TLS
and passes on the `Host` header, such as [Caddy](accounts.md#deployment). An
error that ends the process, such as a stack overflow, disconnects everybody, so
run it under a supervisor that restarts it, such as systemd with
`Restart=always`.

`app` in `src/main.cinch` creates an `App`. These fields are relevant for
deployment:

- `limits` restricts what a browser can send. `usual-limits` allows 10 MB for a
  request with files, 1 MB for an event or any other form, and 400 events in ten
  seconds. It also closes a connection whose browser hasn't read any of a
  response for a minute
- `origins` lists other origins whose pages can submit forms or connect
- `cookie` is the name of the session cookie, which is `session` by default

This poll keeps its votes in memory, so they're lost when the program ends. The
next guide stores them in a [database](databases.md).
