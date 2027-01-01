# Components

Some parts of a page consist of several elements that have to be connected, such
as a field with its label, a hint and an error message. For these, there are
functions in [maratus/ui](../src/maratus/ui.cinch): fields, combo boxes, tables,
dialogs, menus and others. They're also used on the generated pages of
[resources](resources.md).

In this guide, a page for orders is added to the poll from [A live
application](live-application.md).

## Setup

In `src/site.cinch`, add the new page, and the style sheet and the script for the
components:

```diff title="src/site.cinch"
 import maratus/serve/folder (from-folder)
+import maratus/ui as ui

+import orders (orders)
 import poll (Choice, poll)
…
   "/" -> Live (poll votes) layout
+  "/orders" -> Live orders layout
…
       <script defer src="/_maratus/live.js"></script>
+      {ui/head}
```

The state of the new page contains the orders and the input of the form. In a
real application, the orders would be in a [database](databases.md).

```cinch title="src/orders.cinch"
-- Orders for lunch. They're only stored in the state of the open page.
import algebra/semigroup
import data/option as option
import text/scan as scan

import maratus/html
import syntax maratus/html as html
import maratus/live (Event, Failure, Page, Step, View, field, page, stay, view)
import maratus/ui as ui
import maratus/ui (Field, Find, Good, Notice, Picker, Quiet)

export orders

data Order = { who: String, what: String, note: String }

data Orders = {
  all: List Order,
  -- | The input for a new order, and the error message for the person.
  who: Picker,
  what: String,
  note: String,
  problem: Option String,
  notice: Notice,
}

orders: Page
orders = page (View { ..view "Orders" (\_ -> opened []) show-orders, event = on-event })

opened: List Order -> [IO, STM] Result Failure Orders
opened all = do
  who <-? ui/picker people None
  Ok (Orders { all, who, what = "Soup", note = "", problem = None, notice = Quiet })

-- | The people whose names contain these words, with the value and the label of each option.
people: Find
people words =
  let
    small = scan/string-downcase-ascii words
    matches = \name -> scan/string-contains small (scan/string-downcase-ascii name)
  in Ok (map (\name -> (name, name))
    (filter matches ["Ada Baptiste", "Bashir Kaur", "Giulia Moana", "Kofi Asante", "Mei-Ling Tan", "Vera Haddad"]))

on-event: Event -> Orders -> [IO, STM] Result Failure (Step Orders)
on-event event before = do
  who <-? ui/picked people "who" event before.who
  let
    sent = \name old -> option/from old (field name event)
    now = Orders { ..before, who, what = sent "what" before.what, note = sent "note" before.note }
  case (event.name, new-order now) of
    ("order", Ok order) -> do
      fresh <-? opened (append now.all [order])
      stay (Orders { ..fresh, notice = Good "Ordered." })
    ("order", Err problem) -> stay (Orders { ..now, problem = Some problem, notice = Quiet })
    ("clear", _) -> stay (Orders { ..now, all = [], problem = None, notice = Good "Removed." })
    _ -> stay now

new-order: Orders -> Result String Order
new-order now = case now.who.chosen of
  None -> Err "Choose a person."
  Some (_, who) | any (\one -> one.who == who) now.all -> Err (who <> " has already ordered.")
  Some (_, who) -> Ok (Order { who, what = now.what, note = now.note })

fields: Orders -> List Field
fields now =
  [ ui/combo-box "Who" "who" now.who |> ui/needed |> ui/wrong now.problem
  , ui/radio-buttons "Lunch" "what" now.what [("Soup", "Soup"), ("Salad", "Salad"), ("Sandwich", "Sandwich")]
  , ui/field "Note" "note" now.note |> ui/hint "Such as an allergy" ]

show-orders: Orders -> Html
show-orders now = html!{
  <main>
    <h1>Orders</h1>
    {ui/notice now.notice}
    <form phx-change="typed" phx-submit="order">
      {fields now}
      <p class="buttons"><button class="main">Order</button></p>
    </form>
    {ui/table "Orders" [ui/column "Who" (.who), ui/column "Lunch" (.what), ui/column "Note" (.note)] now.all
      |> ui/with-keys (.who)}
    <p><button {ui/opens "clear"}>Remove all</button></p>
    {ui/dialog "clear" "Remove all orders?" html!{
      <form phx-submit="clear">
        <p class="buttons"><button class="main danger">Remove</button> <button {ui/closes "clear"}>Cancel</button></p>
      </form>
    }}
  </main>
}
```

```sh
maratus dev
```

Open `http://localhost:4000/orders`, and type `ka` in the first field.

## Fields

`ui/field "Note" "note" now.note` is a text field with its label, name and
value. The other kinds are `text-area`, `choice`, `radio-buttons`, `checkbox`,
`group` and `combo-box`. Use these functions to change a field:

| Function | Result |
| --- | --- |
| `hint "Such as an allergy"` | a short text below the label |
| `needed` | the field is required. This is only checked in the browser, so check it on the server as well |
| `wrong now.problem` | an error message, or none for `None` |
| `of-type "email"` | another `type` for the `<input>` |
| `attributes [html-attr "maxlength" "80"]` | other attributes for the input |
| `searchable` | for a `choice` with many options, a text field for finding one. The options are filtered in the browser |

A field or a list of fields can be used in the braces of `html!`. At the top of a
long form, `{ui/problems (fields now)}` is a list of all error messages with
links to the fields.

In the example, a message stays on the page until the next order. If it were
removed after each change in the form, the button could move at the moment when
somebody clicks it.

## Combo boxes

A combo box is a text field with a list of options, which are searched on the
server while somebody is typing. Its state is a `Picker`, and there are three
functions for it:

| Function | When to call it |
| --- | --- |
| `picker people None` | in `start`. The second argument is the option that is chosen at first, such as `Some ("7", "Vera Haddad")` |
| `picked people "who" event before.who` | for each event of the form, which has to have a `phx-change` |
| `refreshed people now.who` | in `news`, if the options can change while the page is open |

`people` is the search. For the words that somebody has typed, it returns the
options as pairs of a value and a label. The first 50 are listed. If there are
more, this is mentioned at the end of the list, so use `LIMIT 51` in an SQL
statement. For the rows of a resource, the search is
`choices db sections books actor`, with `choices` from
[maratus/resource/store](../src/maratus/resource/store.cinch). Only rows that
this person can see are found.

`who.chosen` is the value and the label of the chosen option. It's always one
that was returned by the search, even if the event contains another value.

Without JavaScript, a combo box is a `<select>` with the first 50 options. It's
also used like one in a [story](testing.md#stories), as in
`choose "Who" "Bashir Kaur"`.

## Other components

| Function | Result |
| --- | --- |
| `table` | a table with a column for each `column`. On a narrow screen, each row is displayed as a block. If rows are added or removed while the page is open, set a key for each row with `with-keys` |
| `facts` | names with their values, such as the details of one order |
| `notice` | a message after an action, which is also read out by screen readers |
| `dialog` | a dialog, which is opened by a button with the attributes `opens "clear"`. On a live page, it's closed when a form in it has been submitted without errors |
| `menu` | a button with a list of links and other buttons |
| `tabs` | links to different views of a page |
| `page-links` | links to the previous and the next page of a long list |

There is an example of each on the page of
[maratus/ui](../src/maratus/ui.cinch) in the manual.

Buttons are ordinary HTML. The one for the main action has the class `main`, one
that deletes something `danger`, and several buttons in a row are in an element
with the class `buttons`.

## Styles

The colours, fonts and sizes of the components are the [properties of the
theme](static-site.md#styles). To change anything else, write a rule in your own
style sheet, which takes precedence over those in
[ui.css](../client/ui.css). A rule for all lists or tables on a page, such as
`main ul { … }`, also applies to the lists and tables in components, so use a
class instead.

## Pages that aren't live

A live page is only required for combo boxes with a `Picker`. The other
components can be used on any page, and they work without JavaScript, apart from
the search in a field that is `searchable`. For a static site, add `files` from
`maratus/ui` to the list of files, and link `/ui.css` and `/ui.js` in the
layout.
