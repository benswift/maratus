# Shop

```cinch
> import shop
> name: String
> name = "fig"
> label (Item { name, price = 3 })
"fig: 3"
> case "red" of
>   "red" -> total [Item { name, price = 5 }]
>   _ -> 0
5
```
