#!/bin/sh
# Build and run the framework's tests: tests/run.sh [NAME]...
# They are markdown, highlight, assets, live, site, code, data, refuse and schema. Without a
# name, all of them run. data and schema run PostgreSQL servers of their own.
set -eu
cd "$(dirname "$0")/.."
bin=${CINCHWEB_CACHE:-$PWD/build}/tests
mkdir -p "$bin"

program() { sh tools/build.sh "tests/programs/$1.cinch" "$bin/$1"; }

run() {
    case "$1" in
        command) sh tools/build.sh command/main.cinch bin/cinchweb ;;
        markdown) program markdown && uv run tests/markdown.py "$bin/markdown" ;;
        highlight) program highlight && uv run tests/highlight.py "$bin/highlight" ;;
        assets) program assets && uv run tests/assets.py "$bin/assets" ;;
        live) program counter && node tests/live.mjs "$bin/counter" ;;
        site) command_built && uv run tests/site.py bin/cinchweb plain ;;
        code) command_built && uv run tests/site.py bin/cinchweb code ;;
        data) command_built && sh tests/data/run.sh ;;
        refuse) command_built && (cd tests/refuse && cinchweb build) ;;
        schema) node tests/schema.mjs ;;
        *) echo "there's no test called $1" >&2 && return 2 ;;
    esac
}

# Four of the tests use the command, which one of them builds while the others wait.
command_built() {
    until [ -f "$bin/command.result" ]; do sleep 0.2; done
    grep -q passed "$bin/command.result" || { cat "$bin/command.log" && return 1; }
}

# Run a test in the background, with a log and a result.
start() {
    { run "$1" >"$bin/$1.log" 2>&1 && echo passed >"$bin/$1.result" || echo failed >"$bin/$1.result"; } &
}

[ $# -gt 0 ] || set -- markdown highlight assets live site code data refuse schema
rm -f "$bin/command.result"
case " $* " in
    *" site "* | *" code "* | *" data "* | *" refuse "*) start command ;;
esac
# The programs don't depend on each other, so they build at the same time.
for name in "$@"; do start "$name"; done
wait
failed=0
for name in "$@"; do
    echo "$name: $(cat "$bin/$name.result")"
    [ "$(cat "$bin/$name.result")" = passed ] || { failed=1; tail -40 "$bin/$name.log"; }
done
exit $failed
