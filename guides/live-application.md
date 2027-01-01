# A live application

A live page is connected to the server by a WebSocket. When somebody clicks a
button, an event is sent to the server, where the new state of the page is
computed, and only the changed parts of the HTML are sent back. Every other open
page with the same data can be updated at the same time.

```sh
maratus new lunch --live
cd lunch
maratus dev
```

Open `http://localhost:4000` in two windows, and vote in one of them. The page
is in `src/poll.cinch`, the routes and the layout are in `src/site.cinch`, and
the start of the program is in `src/main.cinch`. If you're new to Cinch, read
[Cinch for web developers](cinch.md) first.

## Adding a form

In this version of the page, there is also a form for new choices:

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
  _ | any (\one -> one.name == name) all -> Err "This is already on the list."
  _ -> Ok (Choice { name, votes = 0 })

show-poll: Poll -> Html
show-poll now = html!{
  <main>
    <h1>What's for lunch?</h1>
    <ul role="list" class="choices">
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

When you save the file, the program is compiled again, which takes several
seconds. The open pages are then connected to the new version.

## The parts of a view

Every open page has a separate state, which is a `Poll` in this example. The
fields of a `View` are the functions for creating, updating and rendering it:

| Field | When it's called | Result |
| --- | --- | --- |
| `start` | when somebody opens the page | the initial state |
| `event` | after an event from the browser | the next state |
| `news` | after a message for the page | the next state |
| `topics` | after each change | the topics that the page is subscribed to |
| `title`, `show` | after each change | the title and the HTML |

The arguments of `view` are a title, `start` and `show`. By default, `start` is
also called after a message, and events are ignored. In the poll, both of these
defaults are replaced.

`start` is called twice: for the HTML in the response to the request, and again
when the browser connects. The page is therefore readable before any script has
run, and no state is stored for a browser that never connects.

`event` returns one of these results:

- `stay now`: the page is updated to this state
- `tell ["votes"] now`: a message is also sent to all pages that are subscribed
  to this topic
- `go "/results" now`: another address of this site is opened in the browser

An address on another site isn't opened with `go`, so you can use it with an
address from a visitor. If you want to lead people to another site, such as for
a payment, use an address of your own for which the [answer](#routes-and-the-layout)
is a `redirect`.

A message is only a notification that something has changed. The data is then
read again for each page, so nobody receives data that they aren't allowed to
see. The message is also sent to the page where the event happened, if that page
is subscribed to the topic, so there is no need to read the votes in `on-event`.
If you forget a message, the other pages are out of date. This isn't a compile
error, but it's found by a [test of every order of
events](testing.md#exploring-every-order).

Events are handled one at a time. No other code is run between reading the
choices and adding a new one, so two people can't add the same choice. For the
same reason, everybody has to wait while a slow function is running.

## Markup

`html!` contains HTML. Expressions in braces are Cinch:

| Syntax | Meaning |
| --- | --- |
| `{value}` | a string, a number, `Html` such as other markup or rendered Markdown, or a list of `Html`. For `None`, nothing is added |
| `name={value}` | an attribute with a string or a number as the value. For `True`, the attribute is written without a value, and for `False` and `None` it's omitted |
| `{attributes}` in a tag | several attributes, as a `List HtmlAttr` |
| `@if {test} { … } @else { … }` | one of two blocks. `@else` is optional |
| `@for item in {list} { … }` | the block, repeated for each item of the list. For a list of pairs, use `@for (name, price) in {list} { … }` |

Strings from expressions are escaped. The markup itself is HTML, so write
`&amp;` for an ampersand. White space is preserved, except for a line break and
the indentation after it at the start or the end of an element or a block. At
the start of an `@for` block, this white space is placed between the items
instead.

The whole page is sent when the browser connects, and only the differences after
that. This is the complete response when somebody adds a choice that already
exists:

```json
{"answer":[[689,76,"<input name=\"name\" value=\"Pizza\" aria-describedby=\"problem\" aria-invalid=\"true\">"],[814,0,"This is already on the list."]]}
```

Each change consists of a position in the HTML, the number of characters to
remove there, and the replacement. Positions and lengths are in UTF-16 code
units, as for strings in JavaScript.

In a list, the rows are identified across updates by `phx-key`. Without it, text
that somebody has typed in the first row moves to a new row that's inserted
above it, and the state of checkboxes is lost.

## Events

For elements with these attributes, an event is sent to the server. Most of the
names are the same as in the [bindings of Phoenix
LiveView](https://phoenix-live-view.hexdocs.pm/bindings.html):

| Attribute | When the event is sent |
| --- | --- |
| `phx-click` | when the element is clicked |
| `phx-submit` | when the form is submitted |
| `phx-change` | when a field of the form is changed. With `phx-debounce="300"`, after 300 ms without input, or when the focus leaves the field |
| `phx-focus`, `phx-blur` | when the focus enters or leaves a field |
| `phx-keydown`, `phx-window-keydown` | when a key is pressed in the element, or anywhere in the window |

`event.name` is the value of the attribute. `field "name" event` returns the
value of the form field with this name, or of the attribute `phx-value-name`.
`event.fields` contains all names and values. `_target` is the name of the field
that was changed, entered or left, and `key` is the key of a keyboard event. Any
event can be sent from a browser, whether or not there is a button for it on the
page, so check in `event` what the person is allowed to do.

If a button has the attribute `phx-disable-with="Adding…"`, this text is
displayed after a click, and further clicks are ignored until the response
arrives.

Event names are strings, so a misspelt name isn't a compile error. It's found by
a [story](testing.md#stories) in which the button is clicked and the result is
checked.

## Forms

The state of the poll contains the input of the field and an error message. If
the choice already exists, the input stays in the field and the error appears
below it. After a new choice, both are empty. For a form with more fields, the
state contains an input and an error for each of them. There are
[components](components.md) for fields with a label, a hint and an error message.

What somebody has entered in a field isn't overwritten until the response to an
event with this input has arrived. The `value` from the server is then
displayed, which can be the same text without surrounding spaces. While somebody
is typing, this update is delayed until they leave the field or submit the form.
In a form without `phx-change`, input is preserved until the form is submitted,
or until the `value` from the server is different from the previous one. An
`<input>` without a `value` attribute is never overwritten, unless it's a
checkbox or a radio button.

An event from a form contains the values of all fields. If others can change the
same data, some of these values can be older than those on the server. The event
therefore contains one `_target` for each field with a change that hasn't been
answered yet, and `field "_target" event` returns the latest of them.

On the form itself, `phx-debounce`, `phx-focus` and `phx-blur` apply to all
fields. With `phx-unsaved="yes"` on the form, people are asked for confirmation
before they leave the page. Render `"no"` once everything is saved.

After the response to `phx-submit`, the focus is moved to the field of this form
with `autofocus`, such as the first one with an error.

Use a hidden field for data about the field beside it, such as the version of
the text that somebody has edited. The value of the hidden field is preserved
until the change in the field beside it has been answered. This is how
concurrent changes of the same text are detected in
[maratus/resource/form](../src/maratus/resource/form.cinch).

On a slow connection, people can fill in fields before the script of the page
has loaded. Those changes are sent once the page is connected. After a reload,
or when somebody navigates back to the page, the fields contain the values from
the server.

If the connection breaks, the state of the page is discarded on the server, and
a new one is created with `start` after the browser has reconnected. Every form
with a `phx-change` that somebody has edited is then sent, and handled in
`event` like any other change. In fields that nobody has edited, the new state
is displayed. The focus stays in the field where somebody is typing, even if
this field isn't part of the page after `start` and only reappears in the
response to the form.

State that isn't in a field, such as which section of a page is open, is lost
with the connection. To preserve it, put it in the
[address](#routes-and-the-layout) or in a database.

The value of an incomplete date, time or number is an empty string in every
browser. A form with such a field isn't submitted, even if it has the attribute
`novalidate`, and there is a message from the browser next to the field. This
check is skipped for a button with `formnovalidate`.

## Times

On the server, the time zone of a person isn't known. Times are therefore
stored and sent in UTC, and converted by the script of the page. The functions
for this are in [maratus/times](../src/maratus/times.cinch):

```cinch
show-meeting: Timestamp -> Html
show-meeting starts = html!{
  <p>The meeting starts on {shown-time starts}.</p>
  <form phx-submit="move">
    <label>Start <input type="datetime-local" step="any" phx-utc name="starts" value={utc starts}></label> {time-zone}
    <button>Save</button>
  </form>
}
```

`shown-time` returns an element with the time, as in `1 Mar 2026, 8:30 pm`, and
`time-zone` one with the name of the time zone, as in `Australian Eastern Time`.
In a field with `phx-utc`, people see and enter times in their own time zone.
The `value` and the string in an event are in UTC, as in `2026-03-01T09:30`.
Without `step="any"`, a time with seconds may be rejected by the browser. Check
the range of a time on the server, because `min` and `max` aren't converted.
`utc` returns this string for a timestamp, and `from-utc` parses it:

```cinch
  , event = \event starts -> case from-utc (maybe "" identity (field "starts" event)) of
      Some time -> stay time
      None -> Err (Rejected "Enter a date and a time.")
```

Without JavaScript, times are displayed and entered in UTC. The same applies to
[stories](testing.md), as in `fill "Start" "2026-03-01T09:30"`. Leave out
`phx-utc` for times that don't depend on where somebody is, such as the opening
hours of a library.

## Failures

The result of `start`, `event` and `news` can be a failure, for example if a
database doesn't respond. With `<-?`, the first failure is returned immediately:

```cinch
        _ <-? run db (vote-for id)
        tell ["votes"] now
```

After a failed event, the state of the page and the input in the fields are
unchanged, and an error message is displayed until the next event. If the cause
is in the database or the program, the details are in the log. You only need to
handle a failure yourself if you have a more helpful message.

For checks of your own, return one of these failures:

| Failure | After an event | When somebody opens the page |
| --- | --- | --- |
| `Rejected "The poll is closed."` | this message is displayed on the page | the response is this message with status 403 |
| `Forbidden` | the message is "You can't do this." | the status is 403 |
| `NotFound` | the message is "This doesn't exist any more." | the status is 404 |
| `Elsewhere "/sign-in"` | this address of the site is opened in the browser | the response is a redirect to this address |

If the result of `news` is one of these, the page is reloaded. After any other
failure of `news`, there is a message on the page that it may be out of date,
and `news` is called again every few seconds until it succeeds. The list of
messages is then empty, even if new ones have arrived, so read all data again if
the list is empty.

These error messages are displayed in a `<p class="alert" role="alert">` after
the content of the page. With the styles in `theme.css`, this paragraph is at
the bottom of the window. After two seconds without a connection, a message is
displayed there as well.

## Routes and the layout

`answer` is called for every request, and returns an `Answer`. In this version
of `src/site.cinch`, there is also a script in the layout, `/app.js`, which you
write in the [next section](#javascript-hooks):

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

-- | The first script is for the connection to the server. Put other scripts after it.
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
| `FromFile NAME RESPONSE` | a response with this file as the body, or the requested range of it |

The query of an address, such as `?show=soup`, isn't part of `http/req-path`.
Pass the value to the function for the page, as in
`Live (poll votes (http/req-query-param request "show")) layout`. It's an
`Option String`. When somebody follows the link
`<a href="?show=soup">Only soup</a>`, the page is loaded with the new address.

`from-folder` also returns an `Answer`. Files are streamed, so they can have any
size. In `maratus dev`, open pages are reloaded when you change a file in
`public`.

Without JavaScript, a live page is readable and links work, but buttons with
`phx-click` don't. Forms work if they have a `method` and an `action`, because
they're submitted to `answer`. With `posted (poll votes) "add" layout request`,
such a form is handled like the event `add` of an open page. Forms that are
submitted from other sites are rejected.

## JavaScript hooks

A hook is JavaScript for a single element. This one is for elements with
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

`mounted` is called when the element is added, `beforeUpdate` and `updated`
before and after each update of the page, and `destroyed` when the element is
removed. `disconnected` and `reconnected` are called when the connection
changes. In all of them, `this.el` is the element, and an event can be sent with
`this.pushEvent("vote", { name: "Soup" })`. Hooks can be assigned in several
scripts, as long as each of them has a name of its own.

An attribute that was set in the browser is preserved until the same attribute
is changed on the server. A `<details>` that somebody has opened therefore stays
open. Elements that were added by a script, such as those of a map, an editor or
a player, are removed in the next update. To prevent this, exclude their
container from updates with `phx-update="ignore"`:

```html
    <div id="own" phx-update="ignore"><input id="mine"></div>
```

## Authentication

When the browser connects, `answer` is called again with the address of the page
and the cookies, so that you can look up the current user and pass it to the
page. If somebody else has signed in with the same browser since the page was
loaded, the page is reloaded.

For passkeys, passwords and sessions, see [Accounts](accounts.md). A database is
required for them. With your own authentication, return
`Live (refused (Elsewhere "/sign-in")) layout` for people who haven't signed in.
They're then redirected to this address.

## Deployment

```sh
maratus build --release
```

The compiled program is `build/release/lunch`. A program that was compiled on
Linux can be run on systems with the same version of the C library or a newer
one. The folder `public` has to be in the working directory:

```sh skip
build/release/lunch serve --port 4000
```

Only connections from the same machine are accepted, unless you add
`--everywhere`. Run the program behind a proxy with TLS, because connections to
it aren't encrypted. The `Host` header has to be passed on by the proxy, as in
[Caddy](accounts.md#deployment). After an error that ends the process, such as a
stack overflow, everybody is disconnected, so run the program under a supervisor
that restarts it, such as systemd with `Restart=always`.

`app` in `src/main.cinch` returns an `App`. These fields are relevant for
deployment:

- `limits`: how much can be sent from a browser. In `usual-limits`, this is 10
  MB for a request with files, 1 MB for an event or any other form, and 400
  events in ten seconds. A connection is also closed if the browser hasn't read
  any of a response for a minute
- `origins`: other origins from which form submissions and connections are
  accepted
- `cookie`: the name of the session cookie, which is `session` by default

The votes of this poll are only in memory, so they're lost when the program
ends. In the next guide, they're stored in a [database](databases.md).
