# Accounts

People sign in with a passkey, a password, or a link that works once. Maratus
provides the pages for that, keeps the sessions in the application's database,
and passes the signed-in person to your code.

```sh
maratus new canteen --accounts
cd canteen
maratus dev
```

This is the poll from [A live application](live-application.md), but only for
people with an account, who have one vote each. Nobody can sign in to a new
database yet, so `maratus dev` prints a link for the first account:

```text skip
Sign in as admin@example.org with http://localhost:4000/sign-in/…
http://localhost:4000/
```

The link leads to `/account`, where you add a passkey or a password for the next
time.

| File | Contents |
| --- | --- |
| `migrations/sqlite/0001-accounts.sql` | the tables for accounts, sessions, passkeys and passwords |
| `statements.sql` | among others `member`, which looks a person up |
| `src/members.cinch` | who may do what, and the pages at `/accounts` where admins manage the accounts |
| `src/site.cinch` | the addresses, and the layout with the menu |

## The signed-in person

`signed-in` calls a function of yours for people who have signed in, and
redirects everybody else to `/sign-in`:

```cinch
answer: Db r -> WireRequest -> [IO, STM] Answer
answer db request = files-first "public" request (\_ ->
  signed-in members db layout request (for-members db request))

-- | What's at which address for somebody who has signed in.
for-members: Db r -> WireRequest -> Visit MemberRow -> MemberRow -> [IO, STM] Answer
for-members db request visit me = case split "/" (http/req-path request) of
  ["", ""] -> Live (visited visit (lunch db)) (layout (Some me))
  "" : "accounts" : _ -> pages db visit everybody (layout (Some me)) request
  _ -> Live (refused NotFound) (layout (Some me))
```

`me` is the row of the statement `member`. Add the columns that your pages need:

```sql
-- name: member
-- open: account
SELECT id, name, role FROM account WHERE id = :id AND active;
```

A page that's wrapped in `visited` runs this statement again for each event and
each message. If the session has ended or the account isn't active any more, the
browser goes to `/sign-in`. A new role applies at once, even to pages that are
already open.

`members` connects the statement to the framework:

```cinch
members: Accounts MemberRow
members = Accounts { ..accounts member, may-invite = is-admin }
```

If your code uses its own type for people, convert the row with `map`, as the
[admin](../examples/admin/src/admin/site.cinch) does.

The layout also goes around the framework's pages. It receives `None` for people
who haven't signed in, and otherwise shows a menu with a link to `/account` and a
button for signing out:

```cinch
      <li><a href="/account">{me.name}</a></li>
      <li><form method="post" action="/sign-out"><button>Sign out</button></form></li>
```

## Adding people

Admins add accounts at `/accounts`, which is a [resource](resources.md). The page
of an account has a button for creating a link, and the admin sends that link to
the person. It works once, and expires after three days. Creating another link
for the same account invalidates the first. People who have lost their device or
forgotten their password get a new link in the same way.

An admin can also make an account inactive, which signs the person out on all
their devices and invalidates their link. Once the account is active again, they
sign in with their passkey or password as before. Correcting the address of an
account invalidates its link too.

An admin could open such a link instead of sending it. Whoever creates links can
therefore sign in as anybody, and `may-invite` decides who that is.

The program itself can create links too, such as the first one on a server:

```sh skip
build/release/canteen link admin@example.org https://canteen.example.org
```

## Letting people join

Everybody can register if a page adds the account and sends a link to the
address, which also proves that the address is theirs. `link` creates the link,
and returns its path and the address in the account:

```cinch title="src/join.cinch"
-- Whoever enters an address gets a link, which signs them in. The first time, that also adds the
-- account.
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

-- | The state is the address that a link has gone to.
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

Send the link to `one.email`, because the address that somebody has typed can
differ from it in upper and lower case, and some mail servers treat that as another
mailbox.

The answer is the same whether the address has an account or not, so nobody can
use this page to find out. Limit how many emails it sends before you publish it.

A page for everybody has to be matched before `signed-in`:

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

If such a page depends on who is looking at it, `who members db request` returns
the person, or `None`.

## Tests

In a [story](testing.md), people sign in with a link as they do in a browser:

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

`tests/lunch.cinch` has a shorter way for tests with many people: an address such
as `/as/2` calls `begin`, which signs somebody in without asking for anything.

## Another way to sign in

`begin` is also how an application adds its own way, such as the login of a
university. It creates a session for the account that you pass to it, and redirects
the browser. Apart from whether the account is active, `begin` checks nothing, so
your code has to establish who somebody is before that. A number or an address in
a form or a header proves nothing, because anybody can send one. The signed token
of an identity provider does:

```cinch skip
-- | The university leads the browser back to this address with a token.
returning: Db r -> WireRequest -> [IO, STM] Result Failure Answer
returning db request = do
  email <-? verified-email request
  person <-? query-one db (account-with email)
  begin members db request person.id "/"
```

Your own page can replace the framework's if `answer` matches `/sign-in` before
it calls `signed-in`. The [admin](../examples/admin/README.md#accounts) does that
for its demonstration, in which everybody can choose who they are.

## An existing project

1. Copy the migration from
   [templates/accounts](../templates/accounts/migrations/sqlite/0001-accounts.sql),
   or for PostgreSQL from
   [packages/accounts](../packages/accounts/migrations/postgres/0001-accounts.sql),
   and give it the next number. The table `account` can have other roles and more
   columns, but Maratus needs `id`, `name`, `email` and `active`, and the other
   tables as they are.
2. Add the statement `member`, and call `signed-in` in `answer`. The statement
   needs another name if there's a table called `member`.
3. In `src/main.cinch`, take `start` from `maratus/accounts` instead of
   `maratus/program`, and pass it the database. This `start` prints the first link
   and knows the command `link`.
4. Name the resource for the accounts `accounts`. Its changes then reach the open
   pages of the person whose account it is.

## On a server

Browsers only allow passkeys over HTTPS and on `localhost`. Maratus applies the
same rule to every way of signing in, because others on the network can read a
session's cookie on an unencrypted connection. So put the program behind a proxy
with TLS. It has to pass on the `Host` header and set `X-Forwarded-Proto`, as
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
only use HTTPS for this host in the next year. Without it, somebody who controls a
person's network can answer for the site at `http://`.

A phone needs HTTPS too, so trying a passkey on one during development takes a
tunnel or a proxy with a certificate.

A passkey belongs to the domain where it was created. After a move to another
domain, people need a new link.

## Security

- **Sessions** last for 14 days, which `days` in `Accounts` changes. The cookies
  are `HttpOnly` and `SameSite=Lax`. Over HTTPS they're also `Secure` and have the
  prefix `__Host-`, so that other hosts of the same domain can't set them. The
  database only contains SHA-256 digests of sessions and links, so a copy of it
  lets nobody sign in.
- **`/account`** asks people to sign in again if that was more than 20 minutes
  ago. "Sign out everywhere else", a new password, and removing a password or a
  passkey end all sessions and links of the account, and this browser gets a new
  session.
- **Passkeys** have to verify the person, for example with a fingerprint or a PIN.
  Maratus supports ES256, EdDSA and RS256, and doesn't ask for attestation.
- **Passwords** need 15 characters and can have 1,000. Maratus rejects common
  ones, repetitions, and those built from the name of the site or the person. It
  stores Argon2id hashes with the parameters that OWASP recommends.
- **Guessing** is slowed down per account: after five wrong passwords the account
  waits for 30 seconds, and then twice as long each time, up to an hour. After a
  hundred, only a new password helps. The server also hashes at most 50 passwords
  in ten seconds, because it does nothing else meanwhile. Somebody who guesses can
  therefore block passwords, but not passkeys and links.
- **Unknown addresses** get the same answer as wrong passwords, after the same
  time.
