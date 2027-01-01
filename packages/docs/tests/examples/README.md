# Fruit

Each guide has to import the modules for its examples:

```cinch
> import fruit (Box, Fruit, Apple, boxed)
> box: Box
> box = boxed "green" [Apple]
> box.label
"green"
```

```cinch
> box.weight
0.5
```

In a guide, the language has to be given:

```
> box.nothing
```
