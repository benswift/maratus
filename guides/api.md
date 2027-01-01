# JSON API

Scripts, mobile apps, agents and other programs can use the
[resources](resources.md) of an application through a JSON API. It's based on
the same declarations as the generated pages, with the same permissions and
checks, and open pages are updated after every change. The API is described in
an [OpenAPI](https://www.openapis.org/) document.

The example in this guide is the catalogue of books from the guide on resources.

## Adding the API

```diff title="src/site.cinch"
 import text/http as http
 import text/http (WireRequest)
+import text/scan (string-starts-with)
…
 import maratus/resource (Section, section)
+import maratus/resource/api (WithoutKey, api)
…
   "/" -> Reply (redirect "/books")
+  path | string-starts-with "/api/" path -> api db (WithoutKey ()) sections request
```

Anybody can use this API. The argument of `WithoutKey` is the actor for all
requests. In an application with accounts, [keys](#keys) are used instead.

```sh
maratus dev
```

Add a book in another terminal:

```sh
curl -s http://localhost:4000/api/books --json '{"title": "Middlemarch", "author": "George Eliot", "state": "here"}'
```

```text
{"id":1,"version":1,"title":"Middlemarch","author":"George Eliot","year":null,"state":"here","notes":"","borrower":"","times_lent":0}
```

The response is the new row. The names are those of the columns in the database.

## Requests

| Request | Meaning |
| --- | --- |
| `GET /api/books` | a page of the [list](#lists) |
| `GET /api/books/1` | a single book |
| `POST /api/books` | the action `add` |
| `PATCH /api/books/1` | the action `edit`. Only the values in the request are changed |
| `DELETE /api/books/1` | the action `delete` |
| `POST /api/books/1/lend` | any other action, with the name from the declaration |
| `GET /api/openapi.json` | the [description](#description) of the API |

Pictures aren't included in the API. They can only be uploaded on the pages.

### Changes

Each request that changes a row has to contain the version of the row that you
have read:

```sh
curl -s http://localhost:4000/api/books/1/lend --json '{"version": 1, "borrower": "Kofi"}'
```

```text
{"id":1,"version":2,"title":"Middlemarch","author":"George Eliot","year":null,"state":"lent","notes":"","borrower":"Kofi","times_lent":1}
```

If somebody else has changed the row since, the action isn't performed, and the
status of the response is 409:

```sh
curl -s -X PATCH http://localhost:4000/api/books/1 --json '{"version": 1, "year": 1871}'
```

```text
{"title":"Conflict","status":409,"detail":"“Middlemarch” has changed since you last saw it. Look at it again first."}
```

The version can also be sent in a header, as in `If-Match: "2"`. For `DELETE`,
this is the only way. The status for an old version is then 412.

### Errors

```sh
curl -s http://localhost:4000/api/books --json '{"title": "Emma", "yaer": 1815}'
```

```text
{"title":"Unprocessable Entity","status":422,"detail":"…","errors":{"yaer":"This can't be set here.","author":"Fill this in.","state":"Choose one."}}
```

The response to an invalid request is in the format of
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html). `detail` is a message
for people, and `errors` contains one for each invalid value.

| Status | Meaning |
| --- | --- |
| 400 | the parameters in the address or the JSON are invalid |
| 401 | a valid key is required |
| 403 | the action can't be performed by this person, or not in the current state of the row |
| 404 | the row doesn't exist, or can't be seen by this person |
| 409, 412 | the row has changed |
| 422 | a value is missing or invalid |
| 428 | the version is missing |
| 503 | the database is busy or can't be reached. Send the request again later |

### Lists

```sh
curl -s 'http://localhost:4000/api/books?state=lent&sort=-year'
```

```text
{"rows":[{"id":1,…}],"total":1,"next":null}
```

The parameters are the same as on the page `/books`: filters, `sort` with a
minus sign for the descending order, `q` for a search, and `page`. An unknown
parameter is an error, so that a filter with a typing error isn't ignored. Each
page contains 25 rows. `total` is the number of rows on all pages, and `next` is
the address of the next page.

### Values

| Value | In JSON |
| --- | --- |
| date | `"2026-03-01"` |
| time | `"2026-03-01T09:30:00Z"`. In a request, another offset such as `+11:00` is also possible |
| reference | the ID of the other row. If this person can't see that row, the reference is left out |
| [link](resources.md#links-through-a-join-table) | a list of up to 200 IDs |
| empty value of an optional column | `null` |

In a new row, a value that isn't in the request is the default value of the
column, or otherwise empty.

The rows that refer to a row aren't part of it. For the loans of a book, use a
filter, as in `/api/loans?book_id=1`.

## Choosing the resources

Use `only` to restrict the API to some of the resources, and `with-actions` to
restrict a resource to some of its actions. This API is only for reading books:

```diff title="src/site.cinch"
-import maratus/resource (Section, section)
-import maratus/resource/api (WithoutKey, api)
+import maratus/resource (Section, section, with-actions)
+import maratus/resource/api (WithoutKey, api, only)
…
-  path | string-starts-with "/api/" path -> api db (WithoutKey ()) sections request
+  path | string-starts-with "/api/" path -> api db (WithoutKey ()) public request
…
+-- | The resources for the API.
+public: List (Section Unit)
+public = only [section (with-actions [] books)] sections
+
 layout: WireRequest -> (title: String) -> Html -> Html
```

If you rename a column, the name in the API changes as well. For a response of
your own, match the address before the call of `api`.

## Keys

In an application with [accounts](accounts.md), a program has the permissions of
the person whose key it uses. Set in `members` who can create keys:

```cinch
  , may-have-keys = \_ -> True
```

`by-key members` is then the argument of `api`. This is the route in the
[admin example](../examples/admin/README.md):

```cinch
    (_, "api" : _) -> api db (by-key members) sections request
```

There is a section for keys at `/account`. A new key is displayed once, and only
a digest of it is stored in the database. It's sent in a header with every
request:

```sh skip
curl -s https://shelf.example.org/api/books -H "Authorization: Bearer $KEY"
```

Keys don't expire. People can remove them at `/account`, and the keys of an
inactive account aren't accepted. For a program that should have fewer
permissions than the person, create a separate account.

The table `account_key` is required. If your project was created before this
table was part of the template `accounts`, add it in a new migration.

To accept keys of another kind, use `WithKey` with a function that returns the
actor for a request, or `None`. Scripts on the pages of other sites can't use
the API, because no CORS headers are sent.

## Description

`/api/openapi.json` contains the requests that are possible for this person, the
types of all values, and their limits and options. Clients can be generated from
it, such as types for TypeScript:

```sh skip
curl -s http://localhost:4000/api/openapi.json -o shelf.json
npx openapi-typescript shelf.json -o shelf.d.ts
```

An agent can use the application with the address of this document and a key.

## Tests

In a test, call `api` or `answer` with a request, as in the
[tests of the admin](../examples/admin/tests/api.cinch).
