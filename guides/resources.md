# Resources

A resource declares how people use a table: the labels of its columns, who can
see its rows, and which actions there are. Maratus generates live pages from the
declaration, with a searchable list, a page for each row, and forms. An
application can use resources for some of its tables and pages of its own for
others.

This guide builds a catalogue of books. It assumes that you know [migrations and
statements](databases.md), and starts from the database template without its
poll:

```sh
maratus new shelf --data
cd shelf
rm migrations/*/0001-choices.sql statements.sql src/poll.cinch tests/poll.cinch
```

## A table

```sql title="migrations/sqlite/0001-books.sql"
CREATE TABLE book (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    year INTEGER CONSTRAINT book_year_check CHECK (year BETWEEN 1400 AND 2200),
    state TEXT NOT NULL CONSTRAINT book_state_check CHECK (state IN ('wanted', 'here', 'lent')),
    notes TEXT NOT NULL DEFAULT '',
    CONSTRAINT book_title_author_key UNIQUE (title, author)
) STRICT;
```

```sh
maratus schema
```

A resource needs an `id`, a `version`, and a string column that serves as the
title of a row. Every action that changes a row increments its version, and
contains the version that the person has seen. This is how Maratus detects that
two people are editing the same row. If a statement of yours changes such a row,
it has to increment the version as well. `AUTOINCREMENT` prevents SQLite from
reusing the ID of a deleted row.

## The declaration

```cinch title="src/books.cinch"
-- The resource for books: the labels and rules of its columns, and its actions.
import maratus/data/table (Everything, Only, is)
import maratus/resource (
  Markdown, Resource, add, changing, delete, edit, explained, input, listed, needed, resource,
  searched, setting, shaped, subject, tallied, up-to
)

import schema (Book, book, book-state, book-table)

export books

-- | Everybody can see and change every book.
books: Resource Unit Book
books = resource (subject "books" "book" book-table book.title (\_ -> Everything))
  [input "Title" book.title |> needed |> up-to 200 |> explained "book_title_author_key" "This book is there already."
  , input "Author" book.author |> needed |> up-to 200 |> listed |> searched
  , input "Year" book.year |> listed |> explained "book_year_check" "Choose a year from 1400 to 2200."
  , input "State" book.state |> listed |> tallied
  , input "Notes" book.notes |> shaped Markdown
  ]
  [add (\_ -> Everything)
  , edit (\_ -> Everything)
  , changing "lend" "Lend" "It's lent now." (\_ -> Only (is book.state book-state.here)) |> setting book.state book-state.lent
  , changing "take-back" "Take back" "It's here again." (\_ -> Only (is book.state book-state.lent)) |> setting book.state book-state.here
  , delete (\_ -> Everything)
  ]
```

`subject` takes the resource's name in addresses, the singular of that name, the
table, and the column that serves as the title. Its last argument is a function
that returns the rows that somebody can see.

The first list contains an input for each column that people see, in the order
in which the pages display them. The type of the column determines the form
field: a `CHECK` with a list of strings becomes a select field, a date a date
picker, and a boolean a checkbox. Functions after the pipe operator `|>`
configure an input:

| Function | Effect |
| --- | --- |
| `needed`, `up-to`, `email`, `that` | validate the input. A string can have up to 1,000 characters, or 100,000 in a Markdown or multi-line field, and `up-to` sets a lower limit |
| `explained` | sets the message for a violated constraint of the table, or for a [trigger](databases.md#database-failures) |
| `shaped` | selects a field for Markdown, for several lines or for a picture |
| `labelled`, `with-help`, `starting` | set the labels of the options, a help text below the label, and the initial value in the form for a new row |
| `listed` | adds the column to the list, after the title. People can sort the list by it |
| `searched` | includes the column in the search, as well as the title |
| `filtered`, `tallied` | let people filter the list by a value of the column. `tallied` also displays the number of rows for each value above the list |
| `rising`, `falling` | sort the list by this column by default. Without them, it's sorted by title |
| `only-in ["lend"]`, `only-shown` | determine which actions ask for the input in their form. By default, these are `edit` and `new`, the action that `add` creates |

`stamped "Changed" book.changed-at` would declare a timestamp that every action
updates when it adds or changes a row. Forms have a field for dates, but none
for times yet.

The second list contains the actions. `add`, `edit` and `delete` have default
names and messages. Their argument is a function that returns the rows on which
somebody can perform the action. `adding`, `changing` and `removing` create
other actions. `setting` makes an action set a column to a fixed value, and
`asking` adds a confirmation question.

No input belongs to the form of `lend`, so this action is a button. It only
appears for books whose state is `here`.

An action can also record the time or the person. In the [admin
example](../examples/admin/README.md), whoever adds a row becomes its owner:

```cinch
Action { ..add (changed-by about), sets = \_ actor -> [give about.owner actor.id] }
```

## The generated pages

```cinch title="src/site.cinch"
-- The routes, and the layout around every page.
import effect/stm (STM)
import text/http as http
import text/http (WireRequest)

import maratus/data (Db)
import maratus/html
import syntax maratus/html as html
import maratus/resource/pages (anybody, head, pages)
import maratus/serve (Answer, Reply, redirect)
import maratus/serve/folder (from-folder)
import maratus/words (split)

import books (books)

export answer

answer: Db r -> WireRequest -> [IO, STM] Answer
answer db request = case split "/" (http/req-path request) of
  ["", ""] -> Reply (redirect "/books")
  "" : "books" : _ -> pages db anybody books layout request
  _ -> from-folder "public" request

layout: (title: String) -> Html -> Html
layout title content = html!{
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>{title}</title>
      <link rel="icon" href="data:,">
      {head}
    </head>
    <body><main>{content}</main></body>
  </html>
}
```

The links on these pages start with the first argument of `subject`, so `answer`
has to match the same name, `books`. `head` contains the framework's style
sheets and scripts.

```sh
maratus dev
```

| Address | Page |
| --- | --- |
| `/books` | the list, with 25 books per page. `/books?state=lent&sort=-year&q=eliot` filters, sorts and searches it |
| `/books/new` | the form for a new book |
| `/books/12` | a book, with buttons for its actions |
| `/books/12/edit` | the form for changing it |

All of them are live pages. When somebody lends a book, every open page that
displays it updates, including the count above the list. New rows don't move the
others while somebody is reading the list. Instead, a message says that the list
has changed, and links to its current version.

If two people edit the same book, each of them sees the changes that the other
has saved, in the fields that they haven't edited themselves. If both have
edited the same field, they choose which version to keep. This also works
without JavaScript and after a lost connection.

In the list, people can select several books and lend or delete them together.
The action skips books that can't be lent, and the page displays how many it
skipped. If the action fails for one of the others, it changes none of them.

Without JavaScript, the pages work as ordinary links and forms. Strings that
don't come from the declaration, such as "Search", are in English.

## Errors in a declaration

The compiler can't detect some errors in a declaration, such as an `add` action
that lacks a required column. `gaps` returns a list of these errors, and
`report` passes them to `maratus check` and `maratus dev`:

```diff title="src/main.cinch"
 import maratus/data/sqlite (with-database)
-import maratus/program (asked, finished, start)
+import maratus/program (asked, finished, report, start)
+import maratus/resource/pages (gaps)
 import maratus/serve (app)
 import maratus/terminal (option)
 
+import books (books)
 import schema (migrations)
 import site (answer)
 
 main: [IO, STM] Int
 main = do
+  report (gaps () books)
   words <- asked [("database", "FILE")]
```

```sh fails
perl -pi -e 's/ \|> explained "book_title/ |> explained "books_title/' src/books.cinch
maratus check
```

```text
books: title explains books_title_author_key, which isn't there. The table has book_pkey, …
```

```sh
perl -pi -e 's/ \|> explained "books_title/ |> explained "book_title/' src/books.cinch
maratus check
```

`maratus dev` also displays the errors in the browser, on top of the pages of
the last version without errors. If you have several resources, pass all of
their errors to `report`, as in `append (gaps () books) (gaps () shelves)`.
Without `report`, the pages of a resource with such an error only display a
failure, and the log contains the reason.

## Permissions

The functions in a resource receive the current user, who is called the actor.
The type of the actor is `Unit` in this example, because nobody signs in. In the
admin it's an account:

```cinch
data Actor = { id: Id Account, name: String, role: Role }
```

The functions for a subject and for an action return the rows that an actor can
see or change. The result is `Everything`, `Nothing`, or `Only` with a
condition:

```cinch
seen about actor = case actor.role of
  Admin -> Everything
  Editor -> Only (either-of (is about.state about.published) (is about.owner actor.id))
  Viewer -> Only (is about.state about.published)
```

The condition becomes part of the SQL for every list, count, select field and
single row. An action checks it again in its transaction, whether the action
comes from a form, from an event of an open page or from the program itself. A
form with a value that the action doesn't ask for is rejected.

A `Visit` specifies how the pages look up the actor. They do it again for each
event, because a session can end and a role can change while a page is open.
With [accounts](accounts.md), `signed-in` passes a `Visit` to your function:

```cinch
    _ -> signed-in members db layout request (\visit actor -> page-for db (Visit { ..visit, uploads }) actor request path)
```

The field `follows` of a `Visit` returns the topics of messages about the actor.
When the program changes somebody's role, it sends such a message, and the open
pages of that person look up the role again.

## Relationships

`refers` declares an input for a foreign key, and `may-refer` one for a nullable
foreign key. Their last argument is the `Subject` of the other table, which
specifies the title of its rows and who can see them:

```cinch
  , may-refer "Event" talk.event-id subjects/events |> listed |> filtered
```

`linked` declares a many-to-many relationship through a join table, such as the
authors of a publication. Its arguments include two columns of the join table,
first the one that refers to this row and then the one that refers to the other
row:

```cinch
      , linked "authors" "Authors" authorship.publication-id authorship.person-id subjects/people |> in-order authorship.position |> listed |> filtered
```

`in-order` names the column that stores the position of each entry. When people
change the authors, the action replaces all entries of this row in the join
table, so any other column there gets its default value. With `filtered`, the
list can be filtered by a person, as in `/publications?authors=12`.

People choose the authors in the form of a publication. The page of a person
only displays their publications. `found-by` names the input on the other side
of the relationship. That input has to be `filtered`, because the page links to
the filtered list if a person has more publications than it displays:

```cinch
  , linked "publications" "Publications" authorship.person-id authorship.publication-id subjects/publications |> found-by "authors"
```

The foreign key determines what happens to other rows when a row is deleted.
With `ON DELETE CASCADE` they're deleted as well. Without an `ON DELETE` clause,
the deletion fails, and the page says that other rows still refer to this one.

The titles of rows that somebody can't see are hidden from them in lists and in
select fields. If an author is hidden, the form of the publication doesn't
mention that author, and saving the form keeps the link.

Resources can refer to each other in a cycle, but Cinch modules can't import
each other in a cycle. The admin therefore defines its
[subjects](../examples/admin/src/admin/subjects.cinch) in a separate module.

## Pictures

A string column can contain the file name of an uploaded picture. The action
that changes this column can't ask for any other input, because the browser
uploads the file with a separate form:

```cinch
  , input "Portrait" person.portrait |> shaped Picture |> only-in ["portrait"]
```

```cinch
  [changing "portrait" "Portrait" "Saved." (rights/changed-by subjects/person-owned)]
```

The form accepts PNG and JPEG files of up to 2 MB and up to 4,000 pixels on each
side. The program stores them in the folder that the field `uploads` of the
`Visit` names. It doesn't remove the metadata from a photo, such as the location
where it was taken. When somebody replaces a picture, the old file stays in the
folder.

## Rules across columns

A `CHECK` or `UNIQUE` constraint applies to every program that uses the
database. The field `checks` of a resource contains the rules that also depend
on linked rows. Each rule receives the row as the action would save it, with the
IDs of its links:

```cinch
needs-author: Outcome Publication -> Option (String, String)
needs-author after =
  if holds publication.state publication-state.published after.row && is-empty (maybe [] identity (lookup "authors" after.links))
    then Some ("authors", "A published publication needs an author.")
    else None
```

## Custom pages

`answer` determines the page at each address, so a route of your own before
`"books"` replaces a generated page. The field `more` of a resource adds content
to the page of a row:

```cinch
  , use (Resource { ..resources/events, more = programme-link })
```

```cinch
programme-link: Actor -> Seen Event -> Html
programme-link _ event = html!{<p><a class="button" href={address-of event}>Programme</a></p>}
```

The admin's [programme of an event](../examples/admin/src/admin/programme.cinch)
is a handwritten page. It reads the talks with its own statement, and publishes
several of them with the same action that the generated pages use.
`programme-page` returns a `View` for an actor, and `visited visit` turns it
into a page for the current user:

```cinch
      let page = visited visit (programme-page db id)
```

The name of a resource is also the topic of its messages. A page of yours with
`topics = \_ -> ["books"]` receives a message after every action that changes a
book, whoever performs it and on whichever page. Statements of yours don't send
messages. `topic-of "books" id` is the topic of a single book, which that book's
own page subscribes to.

[maratus/resource/pages](../src/maratus/resource/pages.cinch) exports `visited`
and other functions for custom pages. `notice-part` displays the result of an
action, `trouble-text` returns the reason why an action failed,
`shown-references` returns a list of links to rows, and `row-address` returns
the address of a row.

## Performing actions from code

`act` from [maratus/resource/store](../src/maratus/resource/store.cinch)
performs an action without a page, with the same checks. The admin publishes its
sample data with it:

```cinch
  outcome <- act db about "publish" actor (map (\id -> Chosen { id = Id id, version = 1 }) ids) []
```

The last argument contains a string for each input that the action asks for,
with the name of its column or link, as in
`[("title", "Middlemarch"), ("author", "George Eliot")]`. `asked` creates this
list from typed values, as in `asked [give book.title "Middlemarch"]`, and
`ids-text` returns the string for a link. The result of a successful action
contains messages for open pages. Send them with `Telling`, or from a live page
in the field `messages` of its `Step`.

## Testing

[Stories](testing.md#stories) use the generated pages in the same way as people
do:

```cinch title="tests/books.cinch"
import effect/stm (STM)

import maratus/testing (suite)
import maratus/testing/sqlite (on-sqlite)
import maratus/testing/story (
  Step, choose, click, fill, person, sees, sees-no, story, visit, within
)

import schema (migrations)
import site (answer)

main: [IO, STM] Int
main = do
  stories <- on-sqlite migrations (\db -> do
    twice <- story "a book is only there once" (answer db)
      [person "Vera" [visit "/"]
      , person "Edda" (added "Middlemarch")
      , person "Edda" (added "Middlemarch")
      , person "Edda" [sees "This book is there already."]
      , person "Vera" [click "Show it as it is now", within "table" [sees "Middlemarch"]]
      ]
    lent <- story "only a book that's here can be lent" (answer db)
      [person "Vera" [visit "/books/1"]
      , person "Edda" [visit "/books/1", click "Lend", sees "It's lent now."]
      , person "Vera" [within ".buttons" [sees "Take back", sees-no "Lend"]]
      ]
    [twice, lent])
  suite stories

added: (title: String) -> List Step
added title = [visit "/books/new", fill "Title" title, fill "Author" "George Eliot", choose "State" "Here", click "Add"]
```

```sh
maratus test
```

```text
ok      a book is only there once
ok      only a book that's here can be lent
2 passed
```
