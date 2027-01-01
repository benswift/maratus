# @NAME@

This project uses [Maratus](https://github.com/benswift/maratus), a web
framework in the language [Cinch](https://cinch.systems/). Both are too new to
be known from training, so read the manual before you write any code.

## Manual

Run `maratus docs dependencies` if `build/manuals/llms.txt` doesn't exist, and
after each update of Maratus. It generates the manual of the installed version,
which takes one or two minutes.

Start with `build/manuals/llms.txt`, and follow the link to `benswift/maratus`.
For the language, read the guide "Cinch for web developers". To find a function
by its name or type, search `names.md` in the folder of that manual. Cinch's
standard library isn't part of it, so search the source in
`$CINCH_HOME/packages/stdlib`.

## Commands

- `maratus check`: find errors in the program, the content and the links
- `maratus test`: run the programs in `tests`
- `maratus build`: write the site to `dist`, or compile the application
- `maratus dev`: serve the project at `http://localhost:4000`, and update it
  after each change
- `maratus --help`: list the other commands

If `maratus` isn't found, run `. ./env.sh` in the folder of Maratus first.
