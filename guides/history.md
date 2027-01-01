# History of changes

The actions that people perform on a [resource](resources.md) can be recorded:
who did what and when, with the values before and after it. The entries are rows
of a table in your database, for which there is another resource. Its
permissions, pages and [API](api.md) are declared as usual.

This guide continues with the application from the guide on
[accounts](accounts.md).

## Adding a history

The argument of `maratus history` is the table with the people who perform the
actions:

```sh
maratus history account
```

```text
migrations/sqlite/0003-history.sql: the table for the history
src/entries.cinch: the resource for it. Edit it as you like.
```

At first, nobody can see the entries. Choose a policy for them, here the one for
rows that only admins can see, and add the resource to `sections`:

```diff title="src/entries.cinch"
 import maratus/resource (
-  Actions, Differences, Resource, Sections, falling, filtered, input, listed, nobody, resource,
-  shaped
+  Actions, Differences, Resource, Sections, falling, filtered, input, listed, resource, shaped
 )
 import maratus/resource/history (with-history)
 
+import members (admins)
 import schema (History, MemberRow, history, history-table)
…
-  , seen = nobody
+  , seen = admins
```

```diff title="src/site.cinch"
+import entries (entries)
 import join (join)
…
-sections = [section people]
+sections = [section people, section entries]
```

Then apply `recorded` to each resource whose actions should be recorded:

```diff title="src/people.cinch"
+import entries (recorded)
 import members (admins, members)
…
-people = Resource
+people = recorded (Resource
…
   , more = \me one -> link-button members me one.id
-  }
+  })
```

```sh
maratus dev
```

After an admin has changed the name of an account, there is an entry on the page
of the account:

```text skip
Edit by Admin, 1 Jan 2027, 14:03
Name    from Ada to Ada Lovelace
```

The five newest entries for a row are displayed on its page, with a button for
older ones. The list of all entries is at `/history`, where people can search
and filter them. When a row is deleted, its entries remain in this list.

## What is recorded

There is one entry for each action on a row, whether it's performed on a
generated page, on a [page of your own](resources.md#custom-pages) or with the
API. The entry is added in the transaction of the action, so there is none for
an action that failed.

An entry contains the values that were changed by the action, before and after
it. Only the `inputs` of the resource are recorded, without calculated fields
and the time of the last change. For a new or a deleted row, the entry contains
all values that aren't empty. For references and links, the IDs of the other
rows are stored, and the titles are looked up when the entry is displayed.

There are no entries for these changes:

- changes with your own statements, or with functions for tables such as
  `change-rows`. To record a change in your code, [perform an
  action](resources.md#performing-actions-from-code)
- changes by the database itself, such as rows that are deleted together with
  another one because of `ON DELETE CASCADE`

## Permissions

Whoever can see an entry can also see all values in it, even if the row is
hidden from them now, or has been deleted. Only the titles of other rows depend
on the permissions for those rows. If somebody can't see a row, its ID is
displayed in place of the title.

To show only some of the entries, use a condition. With this one, people can
only see changes to books:

```cinch skip
  , seen = only-if (is history.resource "books")
```

## Old entries

A value that somebody has removed from a row remains in the history. If it can't
be stored any longer, for example because it's personal data, delete the entries
with a statement:

```diff title="statements.sql"
 ON CONFLICT (account_id) DO UPDATE SET dish_id = excluded.dish_id;
+
+-- name: clear-history
+-- open: history
+DELETE FROM history WHERE changed_at < :before;
```

## Queries on the history

The history can be used in statements and [calculated
fields](resources.md#calculated-fields) like any other table. This field is the
time of the last change to an account:

```diff title="statements.sql"
 DELETE FROM history WHERE changed_at < :before;
+
+-- name: account.last-change
+SELECT max(changed_at) FROM history
+WHERE resource = 'accounts' AND row_id = account.id AND may_see(history.id);
```

```diff title="src/people.cinch"
       , input "Active" account.active |> with-help "Nobody can sign in with an inactive account." |> only-in ["role"] |> listed |> filtered
+      , input "Last change" account.last-change |> listed
       ]
```
