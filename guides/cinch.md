# Cinch for web developers

[Cinch](https://cinch.systems/) is a functional language with types. Its compiler
turns a program into one file that runs by itself. This guide has what you need
to read the code in the others and to write your own. The rest is in the
language's [reference](https://github.com/iand675/cinch/blob/main/reference/00-guide.md),
which describes the newest Cinch and so can be ahead of the one that Maratus uses.

```sh
maratus new lunch --live
cd lunch
```

## A module

This one takes orders for lunch, and knows what they cost:

```cinch title="src/orders.cinch"
-- What people order for lunch, and what it costs.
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

-- | An order from the texts of a form, or what's wrong with them.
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

-- | A line for each order, and the sum.
receipt: List Order -> List String
receipt orders =
  let
    line = \one -> nat-to-string one.count <> " " <> one.dish <> ", $" <> nat-to-string (price one)
    whole = foldl (+) 0 (map price orders)
  in append (map line orders) ["$" <> nat-to-string whole <> " in all"]
```

- The file `src/orders.cinch` is the module `orders`, and `src/shop/orders.cinch`
  would be `shop/orders`.
- `import text/show (nat-to-string)` takes one name from a module. After
  `import text/scan as scan`, all of its names are there with a word before them,
  as in `scan/string-strip`. `map` and others that nearly every program needs are
  there without an import.
- `export` lists what other modules can use. `(..)` after a type includes its
  fields or alternatives.
- `data` makes a type. An `Order` is a record with fields, and a `Size` is one of
  two alternatives.
- The type of a function is on the line above it. `price: Order -> Nat` takes an
  `Order` and gives a `Nat`. With more parameters there are more arrows, and the
  last type is the result. The names in `(dish: String)` are for the reader.
- `case`, `if` and `let … in` have a value too, so there's no `return`.
- In a `case`, `Some found | found > 0` only fits if the condition after `|` is
  true, and `_` fits everything.
- Nothing changes a value. `Order { ..one, count = 2 }` is a new record that's
  like `one` apart from its count.
- Some words can't be names, such as `own`, `with`, `module`, `effect` and `meta`.

## From JavaScript

| JavaScript | Cinch |
| --- | --- |
| `add(1, price(one))` | `add 1 (price one)` |
| `one => one.dish` | `\one -> one.dish` |
| `orders.map(price)` | `map price orders` |
| `{ ...one, count: 1 }` | `Order { ..one, count = 1 }` |
| `` `${count} soups` `` | `nat-to-string count <> " soups"` |
| `a !== b`, `!found` | `a /= b`, `not found` |
| `count > 1 ? "soups" : "soup"` | `if count > 1 then "soups" else "soup"` |
| `null` | `None`, and `Some one` if there is one. The type is `Option Order` |
| `throw new Error("Choose a dish.")` | `Err "Choose a dish."`, and `Ok one` if nothing is wrong. The type is `Result String Order` |
| `const text = await read(file)` | `text <- read file` |

Names can have dashes, so a minus needs spaces around it. `<>` joins texts and
lists, and needs `import algebra/semigroup`.

## When something is missing or wrong

`order` gives an order or the reason why there isn't one, and its type says so.
Whoever calls it has to deal with both. A `case` does that, and `<-?` is shorter:
it goes on with what's in an `Ok`, and an `Err` ends the `do` block with that
`Err` as its result. It works in the same way with `Some` and `None`.

## Functions that do something

This is what `src/poll.cinch` does when somebody votes:

```cinch
        atomically (tvar-modify votes (vote name))
        tell ["votes"] now
```

In a `do` block, each line is a step, and the last one is the result.
`name <- step` keeps what a step gives, and `let name = value` names a value. An
`else` on a line of its own has to be further in than its `if`.

Functions with such steps say so in their type, as in `[IO, STM] Int`. `IO` is
for files, the clock and the database, and `STM` for what the pages of a program
share. `price` has neither in its type, so it always gives the same for the same
order, and a test for it needs no server.

The library's `map` and `filter` only take functions like `price`. For the others
there's `each` from [maratus/each](../src/maratus/each.cinch):

```cinch
marks: List String -> [IO] List I64
marks names = each mark names
```

To look at a value while you work, write it to the terminal with `say` from
[maratus/terminal](../src/maratus/terminal.cinch).

## Again and again

There are no loops. `map`, `filter` and `foldl` do most of what they're for.
Otherwise a function calls itself with what's left. This one looks for the first
file that's there:

```cinch
first-there: List String -> [IO] Option String
first-there names = case names of
  [] -> None
  name : rest -> do
    there <- files/exists name
    if there then Some name else first-there rest
```

The compiler checks that such a function ends, so something has to get smaller
with each call, as `rest` does here. `#[diverges]` on the line above a function's
type turns that check off.

## Numbers

| Type | What it holds |
| --- | --- |
| `Nat` | a whole number from 0. A subtraction needs a check first, as in `if count > 0 then count - 1 else 0` |
| `Int` | any whole number |
| `I64` | a whole number from the database. There's no `+` for it, because the sum may not fit. `wrapping-add-i64` starts again at the other end then |
| `F64` | a number with a fraction. `flt-f64` and `feq-f64` compare two of them |

A number in the code, such as `9`, has the type that's needed there.

## Trying it

```cinch title="tests/orders.cinch"
import effect/test (assert, assert-eq)

import maratus/testing (suite)

import orders (Large, Order, Small, order, price, receipt)

main: [IO] Int
main = suite
  [ ("two large soups", [assert-eq "the price" 28 (price soups)])
  , ("a receipt", [assert "the lines" (receipt [soups, salad] == ["2 Soup, $28", "1 Salad, $9", "$37 in all"])])
  , ("no soups", [assert "it's wrong" (is-err (order "Soup" "large" "0"))])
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

The compiler stops at the first mistake, and says what it has found and what it
needs there. Here the `?` in `count <-?` is missing:

```sh fails
perl -pi -e 's/count <-\?/count <-/' src/orders.cinch
maratus test orders
```

```text
src/orders.cinch:28:72: this is a Result String Nat, and a Nat is needed here

  28 |   if dish == "" then Err "Choose a dish." else Ok (Order { dish, size, count })
     |                                                                        ^
```

The place is where `count` is used, and the cause is a few lines above it.

```sh
perl -pi -e 's/count <-/count <-?/' src/orders.cinch
maratus test orders
```
