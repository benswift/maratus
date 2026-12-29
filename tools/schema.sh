#!/bin/sh
# Write a Cinch module with the tables and statements of a project: schema.sh [--check]
#
# In the project's folder it reads migrations/sqlite, migrations/postgres and statements.sql,
# and writes src/schema.cinch. schema.mjs says how. `maratus schema` runs this.
set -eu
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
cache=${MARATUS_CACHE:-$here/../build}
clang=$CINCH_HOME/../llvm/bin/clang
[ -x "$clang" ] || clang=clang

# cinch-sqlite's checker, built once for each version of it
upstream=$here/../upstream/cinch-sqlite
checker=$cache/checker/$(git -C "$upstream" rev-parse --short=12 HEAD)-$(basename "$CINCH_HOME")
if [ ! -x "$checker" ]; then
    sh "$here/sqlite.sh" "$clang" "$cache/sqlite3"
    mkdir -p "$cache/checker"
    # Several projects can get here at the same time.
    SQLITE=$cache/sqlite3/libsqlite3.a sh "$upstream/tools/module.sh" build checker/main.cinch "$checker.$$"
    mv -f "$checker.$$" "$checker"
fi
sh "$here/postgres.sh" run node "$here/schema.mjs" "$checker" "$@"
