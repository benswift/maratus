#!/bin/sh
# Build and run the framework's tests: tests/run.sh [NAME]...
# They are markdown, live and data. Without a name, all of them run. data needs the command
# cinchweb, and runs a PostgreSQL server of its own.
set -eu
cd "$(dirname "$0")/.."
bin=${CINCHWEB_CACHE:-$PWD/build}/tests
mkdir -p "$bin"

program() { sh tools/build.sh "tests/programs/$1.cinch" "$bin/$1"; }

run() {
    case "$1" in
        markdown) program markdown && uv run tests/markdown.py "$bin/markdown" ;;
        live) program counter && node tests/live.mjs "$bin/counter" ;;
        data) sh tests/data/run.sh ;;
        *) echo "there's no test called $1" >&2 && return 2 ;;
    esac
}

[ $# -gt 0 ] || set -- markdown live data
# The programs don't depend on each other, so they build at the same time.
for name in "$@"; do
    { run "$name" >"$bin/$name.log" 2>&1 && echo passed >"$bin/$name.result" || echo failed >"$bin/$name.result"; } &
done
wait
failed=0
for name in "$@"; do
    echo "$name: $(cat "$bin/$name.result")"
    [ "$(cat "$bin/$name.result")" = passed ] || { failed=1; tail -40 "$bin/$name.log"; }
done
exit $failed
