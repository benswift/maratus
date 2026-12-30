# Accounts

People sign in with a passkey, a password, or a link that works once. Maratus
provides the pages for this, stores the sessions in the application's database,
and passes the current user to your code.

```sh
maratus new canteen --accounts
cd canteen
maratus dev
```

This is the poll from [A live application](live-application.md), but only people
with an account can vote, and each of them has one vote. A new database has no
account that anybody can sign in to, so `maratus dev` prints a link for the
first one:

```text skip
Sign in as admin@example.org with http://localhost:4000/sign-in/…
http://localhost:4000/
```

The link leads to `/account`, where you add a passkey or a password for the next
time.

| File | Contents |
| --- | --- |
| `migrations/sqlite/0001-accounts.sql` | the tables for accounts, sessions, passkeys and passwords |
| `statements.sql` | the SQL statements, including `member`, which looks up a person |
| `src/members.cinch` | the permissions, and the pages at `/accounts` where admins manage the accounts |
| `src/site.cinch` | the routes, and the layout with the menu |

## The current user

`signed-in` calls your function for people who have signed in, and redirects
everybody else to `/sign-in`:

```cinch
answer: Db r -> WireRequest -> [IO, STM] Answer
answer db request = files-first "public" request (\_ ->
  signed-in members db layout request (for-members db request))

-- | The routes for somebody who has signed in.
for-members: Db r -> WireRequest -> Visit MemberRow -> MemberRow -> [IO, STM] Answer
for-members db request visit me = case split "/" (http/req-path request) of
  ["", ""] -> Live (visited visit (lunch db)) (layout (Some me))
  "" : "accounts" : _ -> pages db visit everybody (layout (Some me)) request
  _ -> Live (refused NotFound) (layout (Some me))
```

`me` is the row that the statement `member` returns. Add the columns that your
pages need:

```sql
-- name: member
-- open: account
SELECT id, name, role FROM account WHERE id = :id AND active;
```

A page that's wrapped in `visited` runs this statement again for each event and
each message. If the session has ended or the account isn't active any more, the
browser is redirected to `/sign-in`. A new role applies from the next event. If
an admin changes it at `/accounts`, the open pages of that person update at
once.

`members` connects the statement to the framework:

```cinch
members: Accounts MemberRow
members = Accounts { ..accounts member, may-invite = is-admin }
```

If your code has its own type for people, convert the row with `map`, as the
[admin example](../examples/admin/src/admin/site.cinch) does.

The framework's own pages use your layout too. It receives `None` for people who
haven't signed in. For everybody else, it displays a menu with a link to
`/account` and a button for signing out:

```cinch
      <li><a href="/account">{me.name}</a></li>
      <li><form method="post" action="/sign-out"><button>Sign out</button></form></li>
```

## Adding people

Admins add accounts at `/accounts`, which is a [resource](resources.md). The
page of an account has a button that creates a link, and the admin sends this
link to the person. It works once, and expires after three days. A new link for
the same account invalidates the previous one. People who have lost their device
or forgotten their password get a new link in the same way.

An admin can also deactivate an account, which signs the person out on all
devices and invalidates their link. Once the account is active again, they sign
in with their passkey or password as before. A change of an account's email
address invalidates its link too.

An admin could open such a link instead of sending it, so whoever can create
links can sign in as anybody. `may-invite` determines who that is.

The program can create links as well, for example the first one on a server:

```sh skip
build/release/canteen link admin@example.org https://canteen.example.org
```

## Registration

To let everybody register, add a page that creates an account and sends a link
to the email address. Opening the link also proves that the address belongs to
the person. `link` creates the link, and returns its path and the account's
address:

```cinch title="src/join.cinch"
-- Sends a link for signing in to an email address, and creates the account the first time.
import algebra/semigroup
import effect/stm (STM)

import maratus/accounts (link)
import maratus/data (Db, Failure, Taken)
import maratus/data/table (add-row, give)
import maratus/html
import syntax maratus/html as html
import maratus/live (Page, View, field, page, stay, view)
import maratus/terminal (log)
import maratus/words (before)

import schema (account, account-table)

export join

-- | The state is the address that the link was sent to, or an empty string.
join: Db r -> Page
join db = page (View
  { ..view "Join" (\_ -> Ok "") show-form
  , event = \event now -> case field "email" event of
      Some email -> do
        _ <-? send-link db email
        stay email
      None -> stay now
  })

send-link: Db r -> (email: String) -> [IO, STM] Result Failure Unit
send-link db email = do
  added <- add-row db account-table [give account.name (before "@" email), give account.email email]
  _ <-? (case added of
    Ok _ -> Ok ()
    Err (Taken _) -> Ok ()
    Err why -> Err why)
  made <-? link db email
  case made of
    -- Send an email here.
    Some one -> log ("A link for " <> one.email <> ": https://canteen.example.org" <> one.path)
    None -> ()
  Ok ()

show-form: (sent-to: String) -> Html
show-form sent-to = html!{
  <div class="page">
    <h1>Join</h1>
    @if {sent-to == ""} {
      <form phx-submit="join" class="buttons">
        <label for="email">Email</label> <input type="email" id="email" name="email" required>
        <button class="main">Send me a link</button>
      </form>
    } @else {<p>There's a link on its way to {sent-to}.</p>}
  </div>
}
```

Send the link to `one.email`. The address that somebody enters can differ from
it in case, and some mail servers treat that as another mailbox.

The response is the same whether or not the address has an account, so nobody
can use this page to find out who has one. Before you publish this page, limit
how many emails it can send.

Match a public page before the call of `signed-in`:

```diff title="src/site.cinch"
 answer: Db r -> WireRequest -> [IO, STM] Answer
-answer db request = files-first "public" request (\_ ->
-  signed-in members db layout request (for-members db request))
+answer db request = files-first "public" request (\_ -> case http/req-path request of
+  "/join" -> Live (join db) (layout None)
+  _ -> signed-in members db layout request (for-members db request))
…
+import join (join)
 import lunch (lunch)
```

If a public page depends on who is looking at it, `who members db request`
returns the person, or `None`.

## Tests

In a [story](testing.md#stories), people sign in with a link as they do in a
browser:

```cinch title="tests/join.cinch"
import effect/stm (STM)

import maratus/accounts (link)
import maratus/testing (suite)
import maratus/testing/sqlite (on-sqlite)
import maratus/testing/story (click, enter, fill, person, reads, sees, story, visit)

import schema (migrations)
import site (answer)

main: [IO, STM] Int
main = do
  stories <- on-sqlite migrations (\db -> do
    asks <- story "everybody can ask for a link" (answer db)
      [person "Vera" [visit "/join", fill "Email" "vera@example.org", enter, sees "There's a link on its way"]]
    made <- link db "vera@example.org"
    let path = case made of
          Ok (Some one) -> one.path
          _ -> ""
    votes <- story "and vote after opening it" (answer db)
      [person "Vera" [visit path, click "Sign in", visit "/", click "Soup", reads "output" ["1", "0", "0"]]]
    [asks, votes])
  suite stories
```

```sh
maratus test join
```

```text
ok      everybody can ask for a link
ok      and vote after opening it
```

`tests/lunch.cinch` uses a shortcut for tests with many people. It adds a route
such as `/as/2`, which calls `begin` to sign somebody in without a password or a
link.

## Custom authentication

`begin` also connects an application to another way of signing in, such as a
university's identity provider. It creates a session for the account that you
pass to it, if that account is active, and redirects the browser. It doesn't
check who the person is, so your code has to authenticate them first. An ID or
an email address in a form or a header proves nothing, because anybody can send
one. The signed token of an identity provider does, once your code has verified
its signature, audience and expiry:

```cinch skip
-- | The identity provider redirects the browser to this route with a token.
returning: Db r -> WireRequest -> [IO, STM] Result Failure Answer
returning db request = do
  email <-? verified-email request
  person <-? query-one db (account-with email)
  begin members db request person.id "/"
```

To replace the framework's sign-in page with your own, match `/sign-in` in
`answer` before the call of `signed-in`. The [admin
example](../examples/admin/README.md#accounts) does this for its demonstration,
in which everybody can choose who they are.

## Adding accounts to an existing project

1. Copy the migration from
   [templates/accounts](../templates/accounts/migrations/sqlite/0001-accounts.sql),
   or for PostgreSQL from
   [packages/accounts](../packages/accounts/migrations/postgres/0001-accounts.sql),
   and give it the next number. You can change the roles in the table `account`
   and add columns. Maratus needs its columns `id`, `name`, `email` and
   `active`, its index and its trigger, and the other tables unchanged.
2. Insert the first account in a migration, as [the
   template](../templates/accounts/migrations/sqlite/0002-lunch.sql) does.
3. Add the statement `member`, and call `signed-in` in `answer`. The statement
   needs another name if the database has a table called `member`.
4. In `src/main.cinch`, import `start` from `maratus/accounts` instead of
   `maratus/program`, and pass it the database. This version of `start` prints a
   link for the first account, and supports the command `link`.
5. If you add a resource for the accounts, call it `accounts`, and keep the
   column `version`. Its messages then reach the open pages of the person whose
   account has changed.

## Deployment

Browsers only allow passkeys over HTTPS and on `localhost`. Maratus applies the
same rule to every way of signing in, because others on the network can read a
session cookie on an unencrypted connection. Run the program behind a proxy with
TLS. The proxy has to pass on the `Host` header and set `X-Forwarded-Proto`, as
[Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)
does by default. This is a complete `Caddyfile`:

```text skip
canteen.example.org {
  header Strict-Transport-Security max-age=31536000
  reverse_proxy localhost:4000
}
```

Browsers that have received the header
[`Strict-Transport-Security`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security)
use only HTTPS for this host, here for a year. Without it, somebody who controls
a person's network can impersonate the site at `http://`.

A phone needs HTTPS too. To try a passkey on one during development, use a
tunnel or a proxy with a certificate.

A passkey belongs to the domain where it was created. After a move to another
domain, people need a new link.

## Security

- **Sessions** last for 14 days, which the field `days` of `Accounts` changes.
  The cookies are `HttpOnly` and `SameSite=Lax`. Over HTTPS they're also
  `Secure` and have the prefix `__Host-`, so that other hosts of the same domain
  can't set them. The database stores sessions and links as SHA-256 digests, so
  a copy of it contains none that work.
- **`/account`** asks people to sign in again if they last did so more than 20
  minutes ago. "Sign out everywhere else", a new password, and removing a
  password or a passkey end all sessions and links of the account. The current
  browser gets a new session.
- **Passkeys** require user verification, for example by a fingerprint or a PIN.
  Maratus supports ES256, EdDSA and RS256, and doesn't request attestation.
- **Passwords** need at least 15 characters and can have up to 1,000. Maratus
  rejects common passwords, repetitions, keyboard patterns, and passwords that
  are built from the name of the site or the person. It stores Argon2id hashes
  with the parameters that OWASP recommends.
- **Guessing** is limited per account. After five wrong passwords, Maratus
  accepts no password for the account for 30 seconds, and after each further one
  for twice as long, up to an hour. After a hundred wrong passwords in a row,
  the password no longer works, and the person has to sign in another way and
  choose a new one. The server also hashes at most 50 passwords in ten seconds,
  because hashing blocks all other requests. Somebody who guesses can therefore
  block passwords for others, but not passkeys or links.
- **Unknown email addresses** get the same response as wrong passwords, after
  the same time.
