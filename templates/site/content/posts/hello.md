---
title: Hello
date: @DATE@
tags: [first]
---

Pages with a date appear on the front page and in the feeds. The frontmatter at the top of the file
is YAML, with fields such as these:

- `title`, `description` and `date`
- `tags`, with an index page for each tag
- `draft: true`, for a page that's only visible in `maratus dev`

## Code

```cinch
greet: String -> String
greet name = string/concat "Hello, " name
```
