# Types in an example

A type can be defined in an example, and contain itself:

```cinch
> import fruit (Fruit, Apple, Cherry, name, pip, Pip)
> data Bowl a
>   | Empty
>   | Full a (List (Bowl a))
> [Empty, Full Apple [Empty, Full (Cherry "sour") []]]
[Empty, Full Apple [Empty, Full (Cherry "sour") []]]
```

It can have its own instance:

```cinch
> import text/show (Show, show)
> data Weight = { grams: Nat }
> instance Show Weight
>   show weight = show weight.grams <> " g"
> import algebra/semigroup
> Some (Weight { grams = 50 })
Some (50 g)
```

Nothing has to be displayed of a type for which that isn't possible:

```cinch
> data Recipe = { title: String, bake: Fruit -> String }
> map (.title) [Recipe { title = "Crumble", bake = name }]
["Crumble"]
> data Snack = { seed: Pip, size: Nat }
> map (.size) [Snack { seed = pip 1, size = 2 }]
[2]
```

A type from a module that isn't used in the package is displayed with its instance:

```cinch
> import data/net-ip (parse-addr)
> parse-addr "0:0::1"
Ok ::1
```
