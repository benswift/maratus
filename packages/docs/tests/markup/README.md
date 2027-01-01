# Markup

In a guide, everything has to be imported:

```cinch
> import maratus/html
> import syntax maratus/html as html
> import markup (note)
> html!{{note "first"}{note "second"}}
```

This is text:

```cinch
> html-string (note "third")
"<p class=\"note\">third</p>"
```
