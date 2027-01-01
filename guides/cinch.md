# Cinch for web developers

[Cinch](https://cinch.systems/) is a statically typed functional language,
compiled to native executables. This guide is an introduction for reading the
code in the other guides and writing your own. For everything else, see the
[language
reference](https://github.com/iand675/cinch/blob/main/reference/00-guide.md),
which is for the newest version of Cinch and can be ahead of the revision used
by Maratus.

```sh
maratus new lunch --live
cd lunch
```

## A module

This module contains the types for lunch orders, and functions for reading an
order from form fields and calculating prices:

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

- The module `orders` is in the file `src/orders.cinch`. A module `shop/orders`
  would be in `src/shop/orders.cinch`.
- With `import text/show (nat-to-string)`, a single name is imported. With
  `import text/scan as scan`, all names of the module are imported with a
  prefix, as in `scan/string-strip`. No import is required for the prelude,
  which contains `map` and other common functions.
- The names after `export` can be imported by other modules. With `(..)` after a
  type, the fields or constructors are exported too. In an `import`, list each
  constructor that you use, such as `Large` in `import orders (Large, price)`.
  For a record, the name of the type is enough.
- Types are defined with `data`. `Order` is a record, and `Size` is a sum type
  with two constructors.
- The type signature of a function is on the line above the definition. In
  `price: Order -> Nat`, the parameter is an `Order` and the result a `Nat`. If
  there are several parameters, there are several arrows, and the last type is
  the return type. The parameter names in a signature, such as `(dish: String)`,
  are documentation.
- `case`, `if` and `let … in` are expressions, so there is no `return`
  statement.
- In a `case`, `Some found | found > 0` only matches if the guard after `|` is
  true. `_` matches anything.
- Values are immutable. `Order { ..one, count = 2 }` is a copy of `one` with a
  different `count`.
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

Names can contain hyphens, so put spaces around a minus sign. Strings and lists
are concatenated with `<>`, for which `import algebra/semigroup` is required.

## Lists, strings and dates

In the examples of this section, the result of each expression is below it. No
imports are required for these functions for lists:

```cinch
> names: List String
> names = ["Leek", "Tomato", "Leek"]
> length names
3
> filter (\name -> name /= "Leek") names
["Tomato"]
> any (\name -> name == "Salt") names
False
> find (\name -> name > "M") names
Some "Tomato"
> sort (nub names)
["Leek", "Tomato"]
> take 2 (reverse names)
["Leek", "Tomato"]
> concat-map (\name -> [name, "Salt"]) ["Leek", "Tomato"]
["Leek", "Salt", "Tomato", "Salt"]
> filter-map (\(name, grams) -> if grams > 9 then Some name else None) [("Flour", 120), ("Salt", 2)]
["Flour"]
```

`nub` removes duplicates. Use `sort-by` to sort by a field or another value. For
the largest value first, add `Down`. The sum of a field is calculated with
`foldl`:

```cinch
> data Ingredient = { name: String, grams: Nat }
> ingredients: List Ingredient
> ingredients = [Ingredient { name = "Flour", grams = 120 }, Ingredient { name = "Salt", grams = 2 }]
> map (.name) (sort-by (comparing (.grams)) ingredients)
["Salt", "Flour"]
> map (.name) (sort-by (comparing (\one -> Down one.grams)) ingredients)
["Flour", "Salt"]
> foldl (+) 0 (map (.grams) ingredients)
122
```

The functions for strings are in several modules:

```cinch
> import data/string as string
> import text/scan as scan
> import maratus/words (replace, split, whole-number)
> string/length "Süd"
3
> scan/string-strip "  Leek "
"Leek"
> scan/string-contains "ee" "Leek"
True
> scan/string-starts-with "Le" "Leek"
True
> split "," "Leek,Tomato"
["Leek", "Tomato"]
> scan/join ", " ["Leek", "Tomato"]
"Leek, Tomato"
> replace "e" "a" "Leek"
"Laak"
> whole-number "12"
Some 12
```

Dates can be compared like numbers:

```cinch
> import data/time/date (add-days, date-of)
> import text/time/iso (date-from-string, date-to-string)
> date-of 2026 12 24 < date-of 2027 1 1
True
> map date-to-string (add-days 7 (date-of 2026 12 28))
Some "2027-01-04"
> map date-to-string (date-from-string "2027-01-31")
Ok "2027-01-31"
```

`date-of` is only for literals with a day up to 28, so that the date always
exists. For others, use `date` from the same module, which returns an `Option`.

All functions are in the library's documentation of
[lists](https://cinch.systems/packages/stdlib/data/list/),
[strings](https://cinch.systems/packages/stdlib/data/string/) and
[dates](https://cinch.systems/packages/stdlib/data/time/date/).

## Errors and missing values

The result of `order` is a `Result`: either `Ok` with an order, or `Err` with a
message. Both have to be handled by the caller, for example with a `case`. In a
`do` block, `<-?` is a shorthand for this. The value inside an `Ok` is bound to
the name on the left, and at an `Err` the block ends early with that `Err` as
the result. The same applies to `Some` and `None`.

## Effects

In `src/poll.cinch`, a vote is handled with these two lines:

```cinch
        atomically (tvar-modify votes (vote name))
        tell ["votes"] now
```

Each line of a `do` block is a step, and the last line is the result. The result
of a step is bound to a name with `name <- step`, and the value of an expression
with `let name = value`. If a line starts with `else`, indent it further than
the `if`.

The effects of a function are part of the type, as in `[IO, STM] Int`. `IO` is
for files, the clock and the database, and `STM` for memory that is shared
between the pages of an application. There are no effects in the type of
`price`, so it always returns the same result for the same order, and you can
test it without a server.

Only functions without effects can be passed to `map` and `filter` in the
prelude. To call a function with effects for each item of a list, use `each`
from [maratus/each](../src/maratus/each.cinch):

```cinch
marks: List String -> [IO] List I64
marks names = each mark names
```

To print a value while debugging, use `say` from
[maratus/terminal](../src/maratus/terminal.cinch).

## Recursion

There are no loops in Cinch. Use the [functions for
lists](#lists-strings-and-dates) in place of most of them, and a recursive
function for the others. This one returns the first file
that exists:

```cinch
first-there: List String -> [IO] Option String
first-there names = case names of
  [] -> None
  name : rest -> do
    there <- files/exists name
    if there then Some name else first-there rest
```

Recursive functions have to terminate, which is checked during compilation. In
each recursive call, one of the arguments has to be smaller than before, like
`rest` here. To turn this check off for a function, write `#[diverges]` on the
line above the signature.

## Number types

| Type | Values |
| --- | --- |
| `Nat` | natural numbers, including 0. A subtraction is only allowed after a check that the result isn't negative, as in `if count > 0 then count - 1 else 0` |
| `Int` | integers of any size |
| `I64` | 64-bit integers, as in the database. They can be compared, as in `1 <= count && count <= 20`. There is no `+` for them, because the sum can overflow. `wrapping-add-i64` wraps around |
| `F64` | 64-bit floating-point numbers. Compare them with `flt-f64` and `feq-f64` |

The type of a literal such as `9` depends on the context.

For `Nat` and `Int`, the result of `/` is a whole number without the decimals,
and `%` is the remainder. The divisor has to be a literal, or a number for which
there is a check that it isn't 0, as in `if count > 0 then total / count else 0`.
In this example, a weight in grams is converted to kilograms with one decimal:

```cinch
> import algebra/semigroup
> import text/show (nat-to-string)
> kilograms: Nat -> String
> kilograms grams =
>   let tenths = (grams + 50) / 100
>   in nat-to-string (tenths / 10) <> "." <> nat-to-string (tenths % 10)
> kilograms 1250
"1.3"
> kilograms 12000
"12.0"
```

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

Compilation stops at the first error. The message for a type error contains the
type that was found and the type that is required. In this example, the `?` of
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

The error is reported where `count` is used, a few lines below the cause.

```sh
perl -pi -e 's/count <-/count <-?/' src/orders.cinch
maratus test orders
```
