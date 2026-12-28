# A live application

A live page stays connected to the server. When somebody presses a button, the
browser tells the server, and the server sends back what has changed on the page.
It can also tell every other page that shows the same thing.

```sh
cinchweb new lunch --live
cd lunch
cinchweb dev
```

Open `http://localhost:4000` in two windows, and vote in one of them.
`src/poll.cinch` is the page, `src/site.cinch` says what's at which address, and
`src/main.cinch` starts the program.

## A page that everybody can add to

This version of the page also has a form:

```cinch title="src/poll.cinch"
-- A poll that everybody can add to. Everybody who has the page open sees each change as it
-- comes in.
import data/json
import effect/stm (STM, atomically, tvar-modify, tvar-read-io)
import text/scan as scan
import text/show (nat-to-string)
import web/live/template as Live
import syntax web/live/template as live

import cinchweb/live (Event, Page, Step, View, field, message, page, stay, tell)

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
  { start = \_ -> do
      now <- tvar-read-io votes
      Ok (Poll { choices = now, typed = "", problem = "" })
  , event = on-event votes
  , news = \_ now -> again votes now
  , topics = \_ -> ["votes"]
  , title = \_ -> "What's for lunch?"
  , show = show-poll
  })

again: TVar (List Choice) -> Poll -> [IO, STM] Poll
again votes now = do
  after <- tvar-read-io votes
  { ..now, choices = after }

on-event: TVar (List Choice) -> Event -> Poll -> [IO, STM] Step Poll
on-event votes event now = case (event.name, field "name" event) of
  ("vote", Some name) -> do
    atomically (tvar-modify votes (\all -> vote name all))
    after <- again votes now
    tell [message "votes" JNull] after
  ("add", Some typed) -> do
    all <- tvar-read-io votes
    case new-choice (scan/string-strip typed) all of
      Err problem -> stay ({ ..now, typed, problem })
      Ok choice -> do
        atomically (tvar-modify votes (\old -> append old [choice]))
        after <- again votes now
        tell [message "votes" JNull] ({ ..after, typed = "", problem = "" })
  _ -> stay now

vote: String -> List Choice -> List Choice
vote name all = map (\one -> if one.name == name then Choice { ..one, votes = one.votes + 1 } else one) all

new-choice: (name: String) -> List Choice -> Result String Choice
new-choice name all = case () of
  _ | name == "" -> Err "Say what it's called."
  _ | any (\one -> one.name == name) all -> Err "This is there already."
  _ -> Ok (Choice { name, votes = 0 })

show-poll: Poll -> Live/LiveNode
show-poll now = live!{
  <main>
    <h1>What's for lunch?</h1>
    <ul role="list">
      @for one in {now.choices} {
        <li phx-key={one.name}>
          <button phx-click="vote" phx-value-name={one.name}>#{one.name}</button>
          <output phx-hook="count">#{nat-to-string one.votes}</output>
        </li>
      }
    </ul>
    <form phx-submit="add">
      <label>Something else <input name="name" value={now.typed} aria-describedby="problem"
        aria-invalid={if now.problem == "" then "false" else "true"}></label>
      <p id="problem" role="status">#{now.problem}</p>
      <button>Add</button>
    </form>
  </main>
}
```

After you save it, `cinchweb dev` compiles the program again, which takes about
half a minute, and the open pages connect to the new one.

## The parts of a view

Each open page has a state of its own, here a `Poll`. A `View` says what happens
to it:

| Field | When it runs |
| --- | --- |
| `start` | when somebody opens the page. It gives the first state, or the reason why there's none |
| `event` | when somebody does something. It gives the next state |
| `news` | when another page has sent messages. It gets them too, and gives the next state |
| `topics` | after each change, for the messages that this page wants |
| `title` and `show` | after each change |

`start` runs twice: for the HTML that answers the request, and again when the
browser connects. So people can read the page before any script runs, and the
server keeps nothing for a browser that never connects.

`event` ends with one of these:

- `stay now` goes on with this state
- `tell messages now` also sends messages to the pages that follow their topics
- `go address messages now` also sends the browser to another address

A message only says that something has changed, and each page then reads what it
shows again. So a page never gets something that its reader may not see. If you
forget to send a message, the program still compiles, and other pages show
something old. `explore` finds that, as [Testing](testing.md) explains.

The server does one thing at a time. Nothing else happens between reading the
choices and adding one, so two people can't add the same choice. It also means
that everybody waits for a slow function.

## Markup

`live!` is like `html!`, but it knows which parts can change:

| Write | For |
| --- | --- |
| `#{text}` | a text that can change |
| `name={text}` | an attribute that can change |
| `{part}` | other markup, such as what a function with `live!` gives |
| `@{html}` | a `SafeHtml`, such as rendered Markdown |
| `@if {test} { … } @else { … }` | one or the other |
| `@for one in {list} { … }` | something for each entry of a list |

The browser gets the markup once, and after that only the texts and attributes
that are different. This is all that the server sends if somebody adds a choice
that's there already:

```json
["1","4","lv:live","phx_reply",{"status":"ok","response":{"diff":{"1":"Pizza","2":"true","3":"This is there already."}}}]
```

- in a list, `phx-key` says which row is which. Without it, a text that somebody
  has typed in the first row ends up in a row that's added above it, and ticks
  are lost. When one row changes, the server sends the texts of all of them
- a text in braces without the `#` belongs to the markup. If it changes, the
  server sends everything around it again

## Events

An attribute names what the server should hear about:

| Attribute | When the server hears about it |
| --- | --- |
| `phx-click` | when somebody clicks on the element |
| `phx-submit` | when somebody sends the form |
| `phx-change` | when a field of the form changes. With `phx-debounce="300"` it waits until nobody has typed for 300 ms |
| `phx-focus`, `phx-blur` | when somebody comes to a field, or leaves it |
| `phx-keydown`, `phx-window-keydown` | when somebody presses a key in the element, or anywhere |

`event.name` is what the attribute says. `field "name" event` is the field of the
form with this name, or the attribute `phx-value-name`, and `fields event` has
all of them. A browser can send any event, whether or not the page has a button
for it, so `event` checks what somebody may do.

The name of an event is a text, so the compiler doesn't notice a wrong one.
[cinchweb/live/action](../src/cinchweb/live/action.cinch) makes events from a
type of your own, and then it does. A build takes about five seconds longer with
it.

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

On a slow connection, people can fill in fields before the page's script has
arrived. The page sends those changes once it's connected. After a reload, and
when somebody comes back to the page, it shows what the server has.

If the connection breaks, the server drops the state of the page, and `start`
makes a new one when the browser connects again. The page then sends each form
with a `phx-change` in which somebody has changed something, and `event` gets
that like any other change. Fields that nobody has changed show the new state.

| On the form | After a new connection |
| --- | --- |
| `phx-auto-recover="again"` | the event for this is called `again` |
| `phx-auto-recover="ignore"` | the form isn't sent, and shows the new state |

What isn't in a field starts from the beginning, such as which part of a page is
open. If it should last, put it in the address or in a database.

## Addresses

`answer` gets each request and gives an `Answer`. In this version of
`src/site.cinch`, the pages also load a script, which the next section is about:

```cinch title="src/site.cinch"
-- What's at which address, and what's around every page. Files in `public` have addresses such
-- as `/app.css`.
import effect/stm (STM)
import text/http as http
import text/http (WireRequest)
import web/html as Html
import web/types (SafeHtml)
import syntax web/html as html

import cinchweb/serve (Answer, Live)
import cinchweb/serve/folder (from-folder)

import poll (Choice, poll)

export answer

answer: TVar (List Choice) -> WireRequest -> [IO, STM] Answer
answer votes request = case http/req-path request of
  "/" -> Live (poll votes) layout
  _ -> from-folder "public" request

-- | The last script connects the page.
layout: (title: String) -> SafeHtml -> SafeHtml
layout title content = Html/render-html-document (html!{
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{title}</title>
      <link rel="icon" href="data:,">
      <link rel="stylesheet" href="/_cinchweb/theme.css">
      <link rel="stylesheet" href="/app.css">
      <script defer src="/app.js"></script>
      <script defer src="/_cinchweb/live.js"></script>
    </head>
    <body>{content}</body>
  </html>
})
```

| Answer | What the browser gets |
| --- | --- |
| `Live PAGE LAYOUT` | a live page |
| `Reply RESPONSE` | anything else, such as `html-response 200 page` or `redirect "/"` |
| `Telling MESSAGES RESPONSE` | the same, and open pages get the messages |
| `News TOPICS` | the messages themselves, for an `EventSource` |
| `FromFile NAME RESPONSE` | the response with this file as its body, or the part of it that the browser asks for |

`from-folder` gives an `Answer` as well, and downloads can have any size. While
`cinchweb dev` runs, a page loads again when you change a file in `public`.

People can read a live page without JavaScript, but its buttons don't work then.
Links do, and so do forms with an `action`, which arrive at `answer` like every
request. The server only takes a form from its own pages.

## What belongs to the browser

A hook is a script for one element. An element with `phx-hook="count"` gets this
one:

```js title="public/app.js"
// What this application does in the browser itself.
globalThis.cinchwebHooks = {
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

`mounted` runs when the element appears, `updated` after each change on the page,
and `destroyed` when the element goes. `disconnected` and `reconnected` are about
the connection. In all of them, `this.el` is the element, and
`this.pushEvent("vote", { name: "Soup" })` sends an event.

A map, an editor or a player makes elements of its own, and the server would
remove them with its next change. It leaves out what's in an element with
`phx-update="ignore"`:

```html
    <div id="own" phx-update="ignore"><input id="mine"></div>
```

## Who somebody is

When a page connects, the server asks `answer` again, with the address and the
cookies. So `answer` can look up who somebody is and give that to the page.
`start` can then give a reason instead of a state:

| Reason | What happens |
| --- | --- |
| `Err NotFound`, `Err Forbidden` | the browser gets a page with status 404 or 403 |
| `Err (Elsewhere "/sign-in")` | the browser goes there |
| `Err Later` | the browser tries again after a while, for example when a database doesn't answer |

A live page only connects with the cookie `session` that it was opened with, if
there was one. CinchWeb has no accounts or passwords. The admin pilot has a small
example of [sessions in a database](../../pilots/admin/src/admin/session.cinch).

## Put it on a server

```sh
cinchweb build --release
```

This makes the program `build/release/lunch`. It runs on Linux with the same C
library as yours or a newer one, and takes `public` from the folder that you
start it in:

```sh skip
build/release/lunch serve --port 4000
```

It only answers the computer that it runs on, unless you add `--everywhere`. It
speaks plain HTTP, so put it behind a proxy that does TLS and passes the name of
the host on. A mistake in the program that ends it, such as recursion that's too
deep, ends it for everybody. So let something start it again, such as systemd
with `Restart=always`.

`app` in `src/main.cinch` makes an `App`, and these fields of it matter on a
server:

- `secret` signs what the browser gets and sends back. This program makes a new
  one each time it starts, and then open pages load again. With `secret-in FILE`
  it stays the same, and open pages just connect again
- `limits` says how much a browser may send. `usual-limits` allows 10 MB in a
  request and 400 events in ten seconds, and drops a browser that takes nothing
  of an answer for a minute
- `origins` names other sites whose pages may send forms or connect
- `cookie` is the name of the cookie that says who somebody is

This poll has its votes in memory, so they're gone when the program ends. With a
[database](databases.md) they stay.
