# Cinch for web developers

[Cinch](https://cinch.systems/) is a statically typed functional language that
compiles to native executables. This guide covers what you need to read the code
in the other guides and to write your own. The [language
reference](https://github.com/iand675/cinch/blob/main/reference/00-guide.md)
covers the rest. It describes the newest Cinch, which can be ahead of the
revision that Maratus uses.

```sh
maratus new lunch --live
cd lunch
```

## A module

This module defines lunch orders, parses them from form fields and calculates
their prices:

```cinch title="src/orders.cinch"
-- Lunch orders and their prices.
import algebra/semigroup
import text/show (nat-to-string)

import maratus/words (natural-number)

export Order (..), Size (..), order, price, receipt

data Order = { dish: String, size: Size, count: Nat }

data Size
  | Small
  | Large

-- | The price in dollars.
price: Order -> Nat
price one = one.count * (case one.size of
  Small -> 9
  Large -> 14)

-- | Parses an order from the fields of a form, or returns an error message.
order: (dish: String) -> (size: String) -> (count: String) -> Result String Order
order dish given typed = do
  size <-? size-of given
  count <-? (case natural-number typed of
    Some found | found > 0 -> Ok found
    _ -> Err "Say how many you'd like.")
  if dish == "" then Err "Choose a dish." else Ok (Order { dish, size, count })

size-of: String -> Result String Size
size-of name = case name of
  "small" -> Ok Small
  "large" -> Ok Large
  _ -> Err "Choose a size."

-- | One line for each order, followed by the total.
receipt: List Order -> List String
receipt orders =
  let
    line = \one -> nat-to-string one.count <> " " <> one.dish <> ", $" <> nat-to-string (price one)
    whole = foldl (+) 0 (map price orders)
  in append (map line orders) ["$" <> nat-to-string whole <> " in all"]
```

- The file `src/orders.cinch` contains the module `orders`. A file
  `src/shop/orders.cinch` would contain `shop/orders`.
- `import text/show (nat-to-string)` imports one name from a module.
  `import text/scan as scan` imports all of them with a prefix, as in
  `scan/string-strip`. The prelude, which has `map` and other common functions,
  needs no import.
- `export` lists the names that other modules can import. `(..)` after a type
  also exports its fields or constructors.
- `data` defines a type. `Order` is a record, and `Size` is a sum type with two
  constructors.
- A function's type signature is on the line above its definition.
  `price: Order -> Nat` takes an `Order` and returns a `Nat`. A function with
  several parameters has several arrows, and the last type is the return type.
  The parameter names in a signature, such as `(dish: String)`, are
  documentation.
- `case`, `if` and `let … in` are expressions, so there is no `return`
  statement.
- In a `case`, `Some found | found > 0` only matches if the guard after `|` is
  true. `_` matches anything.
- Values are immutable. `Order { ..one, count = 2 }` returns a copy of `one`
  with a different `count`.
- `own`, `with`, `module`, `effect` and `meta` are among the reserved words, so
  they can't be used as names.

## Compared with JavaScript

| JavaScript | Cinch |
| --- | --- |
| `add(1, price(one))` | `add 1 (price one)` |
| `one => one.dish` | `\one -> one.dish` |
| `orders.map(price)` | `map price orders` |
| `{ ...one, count: 1 }` | `Order { ..one, count = 1 }` |
| `` `${count} soups` `` | `nat-to-string count <> " soups"` |
| `a !== b`, `!found` | `a /= b`, `not found` |
| `count > 1 ? "soups" : "soup"` | `if count > 1 then "soups" else "soup"` |
| `null` | `None`, or `Some one` for a value that exists. The type is `Option Order` |
| `throw new Error("Choose a dish.")` | `Err "Choose a dish."`, or `Ok one` for success. The type is `Result String Order` |
| `const text = await read(file)` | `text <- read file` |

Names can contain hyphens, so a minus sign needs spaces around it. `<>`
concatenates strings and lists, and needs `import algebra/semigroup`.

## Errors and missing values

`order` returns a `Result`, which is either `Ok` with an order or `Err` with a
message, and the caller has to handle both. A `case` can match on them. `<-?` is
a shorthand for use in a `do` block: it unwraps an `Ok`, and returns early from
the block with an `Err`. It works in the same way with `Some` and `None`.

## Effects

`src/poll.cinch` handles a vote with these two lines:

```cinch
        atomically (tvar-modify votes (vote name))
        tell ["votes"] now
```

Each line of a `do` block is a step, and the last line is the result.
`name <- step` binds the result of a step, and `let name = value` binds the
value of an expression. If `else` starts a line, indent it further than its
`if`.

A function that performs effects lists them in its type, as in `[IO, STM] Int`.
`IO` covers files, the clock and the database, and `STM` the memory that the
pages of an application share. `price` lists no effects, so it always returns
the same result for the same order, and you can test it without a server.

The prelude's `map` and `filter` only accept functions without effects. To call
a function with effects for each item of a list, use `each` from
[maratus/each](../src/maratus/each.cinch):

```cinch
marks: List String -> [IO] List I64
marks names = each mark names
```

To print a value while debugging, use `say` from
[maratus/terminal](../src/maratus/terminal.cinch).

## Recursion

Cinch has no loops. `map`, `filter` and `foldl` replace most of them, and a
recursive function the others. This one returns the first file that exists:

```cinch
first-there: List String -> [IO] Option String
first-there names = case names of
  [] -> None
  name : rest -> do
    there <- files/exists name
    if there then Some name else first-there rest
```

The compiler checks that a recursive function terminates, so one of its
arguments has to get smaller with each call, as `rest` does here. `#[diverges]`
on the line above a function's signature turns that check off.

## Number types

| Type | Values |
| --- | --- |
| `Nat` | natural numbers, including 0. A subtraction needs a check that the result isn't negative, as in `if count > 0 then count - 1 else 0` |
| `Int` | integers of any size |
| `I64` | 64-bit integers, which the database uses. There is no `+` for them, because the sum can overflow. `wrapping-add-i64` wraps around |
| `F64` | 64-bit floating-point numbers. `flt-f64` and `feq-f64` compare them |

A literal such as `9` has whichever number type its context requires.

## Testing the module

```cinch title="tests/orders.cinch"
import effect/test (assert, assert-eq)

import maratus/testing (suite)

import orders (Large, Order, Small, order, price, receipt)

main: [IO] Int
main = suite
  [ ("two large soups", [assert-eq "the price" 28 (price soups)])
  , ("a receipt", [assert "the lines" (receipt [soups, salad] == ["2 Soup, $28", "1 Salad, $9", "$37 in all"])])
  , ("no soups", [assert "an error" (is-err (order "Soup" "large" "0"))])
  ]

soups: Order
soups = Order { dish = "Soup", size = Large, count = 2 }

salad: Order
salad = Order { ..soups, dish = "Salad", size = Small, count = 1 }
```

```sh
maratus test orders
```

```text
ok      two large soups
ok      a receipt
ok      no soups
3 passed
```

The compiler stops at the first error. For a type error, it reports the type
that it found and the type that it needs. In this example, the `?` of
`count <-?` is missing:

```sh fails
perl -pi -e 's/count <-\?/count <-/' src/orders.cinch
maratus test orders
```

```text
src/orders.cinch:28:72: this is a Result String Nat, and a Nat is needed here

  28 |   if dish == "" then Err "Choose a dish." else Ok (Order { dish, size, count })
     |                                                                        ^
```

The error is reported where `count` is used, and its cause is a few lines above.

```sh
perl -pi -e 's/count <-/count <-?/' src/orders.cinch
maratus test orders
```
