# Accounts

People sign in with a passkey, a password, or a single-use link, and optionally
with an [atproto account](#atproto-accounts) such as one of Bluesky. The pages
for this are part of Maratus, the sessions are stored in the database of the
application, and the current user is passed to your code.

```sh
maratus new canteen --accounts
cd canteen
maratus dev
```

This is the poll from [A live application](live-application.md), but only people
with an account can vote, and each of them has one vote. There is an account for
the first admin in a new database, but no way to sign in to it yet. A link is
therefore printed when `maratus dev` starts:

```text skip
To sign in as admin@example.org, open http://localhost:4000/sign-in/…
http://localhost:4000/
```

With this link, you get to `/account`, where you can add a passkey or a password
for the next time.

| File | Contents |
| --- | --- |
| `migrations/sqlite/0001-accounts.sql` | the tables for accounts, sessions, passkeys, passwords and keys |
| `statements.sql` | the SQL statements, including `member` for looking up a person |
| `src/members.cinch` | the permissions, and the resource for the accounts, which admins manage at `/accounts` |
| `src/site.cinch` | the routes, and the layout with the menu |

## The current user

The function that you pass to `signed-in` is called for people who have signed
in. Everybody else is redirected to `/sign-in`:

```cinch
answer: Db r -> WireRequest -> [IO, STM] Answer
answer db request = files-first "public" request (\_ ->
  signed-in members db (layout request) request (for-members db request))

-- | The routes for somebody who has signed in.
for-members: Db r -> WireRequest -> Visit MemberRow -> MemberRow -> [IO, STM] Answer
for-members db request visit me =
  let inside = layout request (Some me)
  in case http/req-path request of
    "/" -> Live (visited visit (lunch db)) inside
    _ -> pages db visit sections inside request (\_ -> Live (refused NotFound) inside)
```

`me` is the row from the statement `member`. Add the columns that you need on
your pages:

```sql
-- name: member
-- open: account
SELECT id, name, role FROM account WHERE id = :id AND active;
```

For a page inside `visited`, this statement is run again for each event and each
message. If the session has ended or the account is no longer active, the
browser is redirected to `/sign-in`. A new role applies from the next event. If
an admin changes it at `/accounts`, the open pages of that person are updated at
once.

The statement is passed to the framework in `members`:

```cinch
members: Accounts Account MemberRow
members = Accounts { ..accounts member, may-invite = is-admin }
```

If there is a separate type for people in your code, convert the row with `map`,
as in the [admin example](../examples/admin/src/admin/rights.cinch).

Your layout is also used for the pages of the framework. The argument for the
person is `None` if nobody has signed in. In this layout, there is a menu for
everybody else, with a link to `/account` and a button for signing out:

```cinch
      <li><a href="/account">{me.name}</a></li>
      <li><form method="post" action="/sign-out"><button>Sign out</button></form></li>
```

## Adding people

Admins add accounts at `/accounts`, which is a [resource](resources.md). On the
page of an account, they can create a link and send it to the person. A link can
be used once within three days, and becomes invalid when another one is created
for the same account. People who have lost their device or forgotten their
password get a new link in the same way.

When an admin deactivates an account, the person is signed out on all devices,
and their link becomes invalid. Once the account is active again, they sign in
with their passkey or password as before. A link also becomes invalid when the
email address of the account is changed.

An admin could open such a link instead of sending it, so whoever can create
links can sign in as anybody. These people are determined by `may-invite`.

Links can also be created on the command line, for example the first one on a
server:

```sh skip
build/release/canteen link admin@example.org https://canteen.example.org
```

## Keys for an API

A program can use the [JSON API](api.md#keys) of the application with the
permissions of a person. For this, people create a key at `/account`. Who can do
that is determined by `may-have-keys`, by default nobody.

## Registration

If everybody should be able to register, add a page where an account is created
and a link is sent to the email address. Opening the link is also proof that the
address belongs to the person. `link` returns the path of a new link, and the
address of the account:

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
it in case, and could then be another mailbox on some mail servers.

The response is the same whether or not there is an account for the address, so
nobody can use this page to find out who has one. Before you publish this page,
limit the number of emails that can be sent.

Match a public page before the call of `signed-in`:

```diff title="src/site.cinch"
 answer: Db r -> WireRequest -> [IO, STM] Answer
-answer db request = files-first "public" request (\_ ->
-  signed-in members db (layout request) request (for-members db request))
+answer db request = files-first "public" request (\_ -> case http/req-path request of
+  "/join" -> Live (join db) (layout request None)
+  _ -> signed-in members db (layout request) request (for-members db request))
…
+import join (join)
 import lunch (lunch)
```

If a public page depends on who is looking at it, `who members db request`
returns the person, or `None`.

## Atproto accounts

People can also sign in with an account in the
[AT Protocol](https://atproto.com), such as one of Bluesky. They enter their
handle, and then sign in on the server of that account. To add this, set
`atproto` in `src/members.cinch`. The string is the name of your application,
which is displayed to people when they sign in. In `src/main.cinch`, import
another version of `start`:

```diff title="src/members.cinch"
-import maratus/accounts (Accounts, accounts, link-button)
+import maratus/accounts (Accounts, accounts, atproto, link-button)
…
-members = Accounts { ..accounts member, may-invite = is-admin }
+members = Accounts { ..accounts member, may-invite = is-admin, atproto = Some (atproto "Canteen") }
```

```diff title="src/main.cinch"
-import maratus/accounts (start)
+import maratus/accounts/atproto (start)
```

There is then a form for the handle at `/sign-in`, and a section at `/account`
where people add their atproto account. Until somebody has added it, they can't
sign in with it.

To create an account for everybody who signs in for the first time, pass a
statement that returns the ID of the new account to `open-to-all`:

```sql skip
-- name: join
-- open: account
INSERT INTO account (name, email) VALUES (:name, :email) RETURNING id;
```

```cinch skip
everyone: Atproto Account
everyone = atproto "Canteen" |> open-to-all (\one -> join (JoinParams { name = one.name, email = one.email }))
```

`one.name` is the handle, and `one.did` is the permanent ID of the atproto
account. The email address isn't known, so `one.email` is a placeholder that
ends with `.invalid`. It isn't displayed at `/account`, but in your own list of
accounts.

An atproto account is identified by its permanent ID, so people can still sign
in after they have changed their handle. The application only finds out who
somebody is. It can't read or post anything. The access token isn't stored, and
it's revoked after the sign-in if the server of the account supports that.

Requests to other servers are sent by a separate process of the same program,
because no other request can be handled while a function is waiting. It ends
after 20 seconds at the latest, and at most 16 of them run at the same time.

During development, `http://localhost:4000` works without any registration if
the server of the account supports it, which is optional in the specification.
On a server, the metadata of the application is at
`/sign-in/atproto/client.json`. It has to be publicly available over HTTPS, so
don't put the site behind another login.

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

For tests with many people, there is a shortcut in `tests/lunch.cinch`: an
additional route such as `/as/2`, where somebody is signed in with `begin`,
without a password or a link.

## Custom authentication

Use `begin` for any other way of signing in, such as the identity provider of a
university. A session is created for the account that you pass to it, if that
account is active, and the browser is redirected. There is no check of who the
person is, so authenticate them first. An ID or an email address in a form or a
header is no proof, because anybody can send one. The signed token of an
identity provider is proof, once you have verified the signature, audience and
expiry:

```cinch skip
-- | The identity provider redirects the browser to this route with a token.
returning: Db r -> WireRequest -> [IO, STM] Result Failure Answer
returning db request = do
  email <-? verified-email request
  person <-? query-one db (account-with email)
  begin members db request person.id "/"
```

To replace the sign-in page of the framework with your own, match `/sign-in` in
`answer` before the call of `signed-in`. There is an example in the
[admin](../examples/admin/README.md#accounts), where everybody can choose who
they are for the demonstration.

## Adding accounts to an existing project

1. Copy the migration from
   [templates/accounts](../templates/accounts/migrations/sqlite/0001-accounts.sql),
   or for PostgreSQL from
   [packages/accounts](../packages/accounts/migrations/postgres/0001-accounts.sql),
   and change the number to the next one in your project. You can change the
   roles in the table `account` and add columns. The columns `id`, `name`,
   `email` and `active`, the index and the trigger of this table are required.
   Don't change the other tables.
2. Insert the first account in a migration, as in [the
   template](../templates/accounts/migrations/sqlite/0002-lunch.sql).
3. Add the statement `member`, and call `signed-in` in `answer`. If there is a
   table called `member` in the database, choose another name for the statement.
4. In `src/main.cinch`, import `start` from `maratus/accounts` instead of
   `maratus/program`, and pass the database to it. With this version of `start`,
   a link for the first account is printed, and links can be created with the
   command `link`.
5. If you add a resource for the accounts, call it `accounts`, and keep the
   column `version`. The open pages of a person are then updated when the
   account is changed.

## Deployment

Passkeys are only available over HTTPS and on `localhost`. In Maratus, the same
applies to every way of signing in, because a session cookie can be read by
others on the network if the connection isn't encrypted. Run the program behind
a proxy with TLS. The proxy has to pass on the `Host` header and set
`X-Forwarded-Proto`, which is the default in
[Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults).
This is a complete `Caddyfile`:

```text skip
canteen.example.org {
  header Strict-Transport-Security max-age=31536000
  reverse_proxy localhost:4000
}
```

Once a browser has received the header
[`Strict-Transport-Security`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security),
it only uses HTTPS for this host, here for a year. Without this header, somebody
who controls a person's network can impersonate the site at `http://`.

HTTPS is also required on a phone. To try a passkey there during development,
use a tunnel or a proxy with a certificate.

A passkey belongs to the domain where it was created. After a move to another
domain, people need a new link.

## Security

- **Sessions** last for 14 days. To change this, set the field `days` of
  `Accounts`. The cookies are `HttpOnly` and `SameSite=Lax`. Over HTTPS they're
  also `Secure` and have the prefix `__Host-`, so that they can't be set by
  other hosts of the same domain. Sessions and links are stored as SHA-256
  digests, so a copy of the database contains none that work.
- **`/account`**: people have to sign in again if they last did so more than 20
  minutes ago. After "Sign out everywhere else", a new password, or the removal
  of a password or a passkey, all sessions and links of the account are ended,
  and a new session is started in the current browser.
- **Keys** for an API are only displayed when they're created. They're stored as
  SHA-256 digests, and each has 256 random bits. They stay valid after "Sign out
  everywhere else" and after a new password.
- **Passkeys**: user verification is required, for example by a fingerprint or a
  PIN. ES256, EdDSA and RS256 are supported, and attestation isn't requested.
- **Passwords** must have between 15 and 1,000 characters. Common passwords,
  repetitions, keyboard patterns, and passwords that are built from the name of
  the site or the person are rejected. Passwords are stored as Argon2id hashes
  with the parameters that OWASP recommends.
- **Guessing** is limited per account. After five wrong passwords in a row, no
  password is accepted for the account for 30 seconds, and after each further
  one for twice as long, up to an hour. After a hundred wrong passwords in a
  row, the password can't be used any more, and the person has to sign in
  another way and choose a new one. At most 50 passwords are hashed in ten
  seconds, because no other request can be handled while a password is hashed.
  Somebody who guesses can therefore block passwords for others, but not
  passkeys or links.
- **Atproto accounts**: the OAuth profile of the specification is implemented,
  with pushed requests, PKCE and DPoP. A handle is only accepted if it's also in
  the public document of the account. Requests are only sent to public addresses
  over HTTPS. The handles that people enter are sent to the DNS service of
  Cloudflare, or to another one with the same API, which is in the field
  `settings` of `Atproto`.
- **Unknown email addresses**: the response is the same as for a wrong password,
  after the same time.
