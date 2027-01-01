# Documenting a package

`maratus docs` generates the manual of a Cinch package from its comments and its
Markdown files. The types are from the compiler, and the examples in the
comments are run each time, so that a wrong result is found before anyone reads
it.

## A package

Any folder with a `package.toml` and some modules can have a manual. This
package is for recipes:

```sh
mkdir kitchen
cd kitchen
```

```toml title="package.toml"
schema = 2
name = "edda/kitchen"
version = "0.1.0"
modules = [{ path = "src/kitchen.cinch" }]
```

```cinch title="src/kitchen.cinch"
-- | Amounts for recipes.
export Amount (..), for-guests

-- | An ingredient and its weight.
data Amount = { grams: Nat, of-what: String }

-- | The amount for this number of people. A recipe is for four.
--
--   > for-guests 6 (Amount { grams = 200, of-what = "flour" })
for-guests: (guests: Nat) -> Amount -> Amount
for-guests guests amount = Amount { ..amount, grams = amount.grams * guests / 4 }
```

A comment that starts with `-- |` is for the declaration below it, and the one
at the top of the file is for the module. The first sentence is also displayed in
lists and search results, so it should be enough to recognise a function.

Comments are Markdown, with these differences:

- a name in backticks is converted to a link if it's in scope in the module
- code is indented by two spaces, below an empty line
- the lines of a table can't start with `|`, because `-- |` is the start of a new
  comment. Write `name | grams`

## Examples

The line that starts with `>` is an example, written as in the REPL of Cinch. It
has no result yet:

```sh fails
maratus docs check
```

```text
src/kitchen.cinch:9: there's no result below this example

  > for-guests 6 (Amount { grams = 200, of-what = "flour" })
  Amount { grams = 300, of-what = "flour" }
```

If this is the result that you expect, copy it to the comment:

```diff title="src/kitchen.cinch"
 --   > for-guests 6 (Amount { grams = 200, of-what = "flour" })
+--   Amount { grams = 300, of-what = "flour" }
```

```sh
maratus docs check
```

```text
1 example passed, no problems
```

From now on, a change to the function with another result is reported in the same
way. The exit status is then 1, so you can run this command in CI.

The public names of the module can be used in its examples. Anything else has to
be imported. An example can also contain definitions, and the following lines of
an expression or a definition are indented:

```diff title="src/kitchen.cinch"
-export Amount (..), for-guests
+export Amount (..), for-guests, total
…
 for-guests guests amount = Amount { ..amount, grams = amount.grams * guests / 4 }
+
+-- | The weight of all ingredients in grams.
+--
+--   > dough: List Amount
+--   > dough =
+--   >   [ Amount { grams = 300, of-what = "flour" }
+--   >   , Amount { grams = 90, of-what = "butter" }
+--   >   ]
+--   > total dough
+--   390
+--   > total (map (for-guests 8) dough)
+--   780
+total: List Amount -> Nat
+total amounts = foldl (\sum one -> sum + one.grams) 0 amounts
```

`map` isn't only for lists, so the type of a list in brackets can be ambiguous in
a call such as `map (for-guests 8) […]`. In this case, define a name with a type
first, like `dough`.

These rules apply to results:

- a value is written as in Cinch code, and can be on several lines. A type
  doesn't need `deriving (Show)` for this
- if a type has an instance of `Show` that isn't derived, or if its constructors
  are private, the result is the string from `show`
- if something is printed, the output is above the result, and a result of `()`
  is left out
- an example can take five seconds

## Guides

The README is the first page of the manual. The Markdown files in `guides` and
`docs` are pages too, and so is the changelog. Examples in these files are in
code blocks with the language `cinch`, and have to import what they use:

````markdown title="README.md"
# Kitchen

Calculations for recipes, such as the [total weight](symbol:kitchen.total) of
the ingredients.

```cinch
> import kitchen (Amount, for-guests)
> for-guests 2 (Amount { grams = 500, of-what = "potatoes" })
Amount { grams = 250, of-what = "potatoes" }
```
````

With `symbol:`, a link leads to a name in any module of the package or of its
dependencies, and this is also possible in comments. Links between the files are
converted to links between the pages, and `maratus docs check` reports those
without a target.

If an example needs a complete program, use a block that starts with
` ```cinch test `. It's described in the
[reference of Cinch](https://github.com/iand675/cinch/blob/main/reference/28-documentation.md).

## Examples with HTML

If the result of an example is HTML, leave it out. In the manual, the example is
then displayed as in a browser, with the source of the HTML below it. Here is a
list of ingredients for the pages of a website:

```diff title="package.toml"
-modules = [{ path = "src/kitchen.cinch" }]
+modules = [
+  { path = "src/kitchen.cinch" },
+  { name = "kitchen/page", path = "src/kitchen/page.cinch" },
+]
+
+[dependencies]
+"benswift/maratus" = "0.1.0"
+
+[maratus.docs]
+styles = ["benswift/maratus/client/theme.css", "client/kitchen.css"]
```

```cinch title="src/kitchen/page.cinch"
-- | Parts of pages with recipes.
import maratus/html
import syntax maratus/html as html

import kitchen (Amount)

export ingredients

-- | The ingredients with their weights.
--
--   > import kitchen (Amount)
--   > ingredients
--   >   [ Amount { grams = 300, of-what = "flour" }
--   >   , Amount { grams = 90, of-what = "butter" }
--   >   ]
ingredients: List Amount -> Html
ingredients amounts = html!{
  <ul class="ingredients">
    @for one in {amounts} {<li><b>{one.grams} g</b> {one.of-what}</li>}
  </ul>
}
```

```css title="client/kitchen.css"
.ingredients {
  padding: 1rem 2rem;
  border: 1px solid;
}
```

```sh
maratus docs check
```

```text
5 examples passed, no problems
```

The stylesheets in `styles` are only for these examples, and are linked in this
order. The path of one in a dependency starts with the name of that package.
Without any stylesheets, the HTML has the default styles of the browser.

These rules apply to HTML:

- `html!{…}` can be used in the examples of any module that imports it. In a
  guide, both of its imports are required, as at the top of this module
- a complete page has to start with `<!doctype html>` or `<html>`. Anything else
  is displayed as a part of a page
- a dialog, a menu with `popover` and a `<details>` element can be opened, but
  scripts, forms and links have no effect
- images and fonts of the package aren't included, and images from other sites
  aren't loaded
- if there's a result in the comment, it's compared and displayed as text

## Trying other values

In the generated manual, readers can change the strings and numbers in an
example, such as the number of guests, and the new result is displayed below it.
You don't have to add anything to the comments for this. The examples of each
page are also compiled to WebAssembly, and run in the browser.

Only the values in the expression above a result can be changed. Those in a
definition or a pattern can't, and these examples always stay the same:

- those that use files, processes, the network or a C library, because these
  aren't available in a browser
- those of a module that can't be compiled for a browser, for example because it
  has a definition that only exists for Linux. This also applies to the modules
  that it imports, and in a guide, to all modules that are imported in its
  examples
- those in which a value has to meet a condition, for example that it isn't zero,
  or that it's a month from 1 to 12
- those with more than 100 strings and numbers
- those with a different result in a browser, or without one after a second

If a reader writes a value with which an example runs for more than two seconds,
it's stopped. There is also a limit of 32 MB for its memory.

Compiling the programs takes a few seconds for each page, so this step is left
out with `maratus docs dev`. To try it, generate the complete manual, and open
`build/docs/index.html` in a browser:

```sh
maratus docs
```

## Reading the manual

```sh
maratus docs dev
```

Open the address from the output. There's a page for each module with its types
and comments, and another one with its source code. Press `/` to search for a
name, a type or a word. Open pages are updated after each change to a file.

The page "About this manual" in the menu lists failed examples, broken links and
public names without a comment.

Every page is also available as Markdown, for example `modules/kitchen.md`. For
a language model, start with `llms.txt`, which is a list of them.

## Publishing

```sh
maratus docs all . --out public
```

The manual is in `public/edda/kitchen/0.1.0`. This is a static site, so you can
upload the folder `public` to any web server. If you run the command again after
changing the version in `package.toml`, the manual of the old version stays in
this folder, and every page contains a menu with both versions.

The [README of `maratus docs`](../README.md) describes the other options and the
format of the files.
