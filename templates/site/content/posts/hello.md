---
title: Hello
date: @DATE@
tags: [first]
---

A page with a date shows up in the list on the front page and in the feed. The lines at the top
say things about the page:

- `title`, `description` and `date`
- `tags`, each of which gets a page of its own
- `draft: true`, which keeps a page out of `cinchweb build`

## Code

```cinch
greet: String -> String
greet name = string/concat "Hello, " name
```
