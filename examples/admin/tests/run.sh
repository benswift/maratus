#!/bin/sh
# Run the tests of the admin on SQLite and PostgreSQL: tests/run.sh [--release]
# First, the migrations are checked, and the program and the suite are built, all in parallel. Then
# the pages are tested over HTTP, in Chrome, in Firefox, and with failures of the database and the
# disk. CHROME and FIREFOX can be set to the paths of the browsers. With fewer than 12 processors,
# these four parts run one after the other. With --release, the program and the suite are releases.
set -eu
cd "$(dirname "$0")/.."
logs=$PWD/build/logs
# Each program also fails if some memory was never freed at its end.
export CINCH_LEAK_CHECK=1
[ "${1:-}" != --release ] || export ADMIN=build/release/admin
mkdir -p "$logs"
rm -f "${logs:?}"/*

# start NAME COMMAND...: run a command in the background. If it isn't possible on this computer, the
# exit status of the command is 77.
start() {
    name=$1
    shift
    {
        result=passed
        "$@" >"$logs/$name.log" 2>&1 || { [ $? = 77 ] && result=skipped || result=failed; }
        echo $result >"$logs/$name.result"
    } &
}

# finish NAME...: wait for these commands, and print the end of the output of each failed one.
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
start suite maratus test "$@"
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
