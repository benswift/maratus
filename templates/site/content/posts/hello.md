---
title: Hello
date: @DATE@
tags: [first]
---

Pages with a date appear on the front page and in the feeds. The frontmatter at the top of the file
is YAML, with fields such as these:

- `title`, `description` and `date`
- `tags`: each tag has an index page
- `draft: true`: `maratus build` omits the page, and `maratus dev` displays it

## Code

```cinch
greet: String -> String
greet name = string/concat "Hello, " name
```
