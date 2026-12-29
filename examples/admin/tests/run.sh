#!/bin/sh
# Run the admin's tests on SQLite and PostgreSQL: tests/run.sh [--release]
# First the migrations, the program and the suite, at the same time. Then the pages, over HTTP
# and in Chrome and Firefox, which CHROME and FIREFOX can name, and what happens when a database
# or a disk fails. With fewer than 12 processors those four run one after the other.
# With --release the program and the suite are built as for a release.
set -eu
cd "$(dirname "$0")/.."
logs=$PWD/build/logs
[ "${1:-}" != --release ] || export ADMIN=build/release/admin
mkdir -p "$logs"
rm -f "${logs:?}"/*

# start NAME COMMAND...: run it in the background. One that ends with 77 can't run here.
start() {
    name=$1
    shift
    {
        result=passed
        "$@" >"$logs/$name.log" 2>&1 || { [ $? = 77 ] && result=skipped || result=failed; }
        echo $result >"$logs/$name.result"
    } &
}

# finish NAME...: wait for them, and show the end of the output of each that hasn't passed.
finish() {
    wait
    failed=0
    for name in "$@"; do
        result=$(cat "$logs/$name.result")
        echo "$name: $result"
        [ "$result" = passed ] || grep -v '^ok' "$logs/$name.log" | tail -60
        [ "$result" != failed ] || failed=1
    done
    return $failed
}

start schema maratus schema --check
start suite maratus postgres run maratus test "$@"
start build maratus build "$@"
finish schema suite build
next() { [ "$(getconf _NPROCESSORS_ONLN)" -ge 12 ] || wait; }
start http maratus postgres run node tests/http.mjs
next
start chrome maratus postgres run node tests/browser.mjs
next
start firefox env BROWSER=firefox maratus postgres run node tests/browser.mjs
next
start failures maratus postgres run node tests/failures.mjs
finish http chrome firefox failures
