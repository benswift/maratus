#!/bin/sh
# Build and run the framework's tests: tests/run.sh [NAME]... With RELEASE=1, their programs are
# built as for a release.
# They are parts, system, arriving, markdown, decks, highlight, form, uploads, accounts,
# signing-in, passkeys, story, fields, connection, assets, live, floods, downloads, site, code,
# messages, browser, slides, data, refuse and schema.
# Without a name, all of them run. `pages` stands for those that open connections or browsers, and
# `programs` for the others. guides does what the guides say, and only runs by its name.
# data, signing-in, schema and guides run PostgreSQL servers of their own. browser, passkeys,
# decks, fields, slides and guides need a Chrome, which CHROME can name. browser, passkeys, decks
# and fields also use a Firefox if there's one. JOBS is how many of the programs are compiled at
# the same time. Unless it's set, that's one for each processor and for each 3 GB of memory, but
# 12 at most. With fewer than 12, tests that measure, use a browser or compile by themselves run
# one at a time.
set -eu
cd "$(dirname "$0")/.."
bin=${MARATUS_CACHE:-$PWD/build}/tests
mkdir -p "$bin"

# A pipe with a line for each job. A compile takes one out, and puts it back at the end. The other
# pipe has a single line, for a test that runs alone. A folder can't do that: with the mkdir of
# Ubuntu 26.04, two processes can both make the same one.
processors=$(getconf _NPROCESSORS_ONLN)
# A compile needs 2 GB, and what the tests start comes on top. The first command is for macOS.
memory=$(sysctl -n hw.memsize 2>/dev/null || awk '/^MemTotal/ { printf "%.0f", $2 * 1024 }' /proc/meminfo)
most=$((memory < 6000000000 ? 1 : memory / 3000000000))
[ "$most" -le 12 ] || most=12
jobs=${JOBS:-$((processors < most ? processors : most))}
# For tests that compile several programs by themselves
export JOBS="$jobs"
pipes=$(mktemp -d "$bin/pipes.XXXXXX")
mkfifo "$pipes/jobs" "$pipes/alone"
exec 3<>"$pipes/jobs" 4<>"$pipes/alone"
rm -r "$pipes"
give() { for _ in $(seq "$1"); do echo >&3; done; }
take() { for _ in $(seq "$1"); do read -r _ <&3; done; }
give "$jobs"
echo >&4

program() {
    take 1
    status=0
    sh tools/build.sh "tests/programs/$1.cinch" "$bin/$1" || status=$?
    give 1
    return $status
}

alone() {
    if [ "$jobs" -ge 12 ]; then
        "$@"
        return
    fi
    read -r _ <&4
    take "$jobs"
    status=0
    "$@" || status=$?
    give "$jobs"
    echo >&4
    return $status
}

run() {
    case "$1" in
        command) sh tools/build.sh command/main.cinch bin/maratus ;;
        maratus-slides) sh tools/build.sh command/slides.cinch bin/maratus-slides ;;
        parts) program parts && "$bin/parts" ;;
        system) program system && uv run tests/system.py "$bin/system" ;;
        arriving) program arriving && "$bin/arriving" ;;
        markdown) program markdown && uv run tests/markdown.py "$bin/markdown" ;;
        decks) program decks && "$bin/decks" && alone node tests/decks.mjs "$bin/decks" "$bin/talks" ;;
        highlight) program highlight && uv run tests/highlight.py "$bin/highlight" ;;
        form) program form && "$bin/form" ;;
        uploads) program uploads && rm -rf "${bin:?}/kept" && "$bin/uploads" "$bin/kept" ;;
        accounts) program accounts && node tests/accounts.mjs "$bin/accounts" ;;
        signing-in) built command && alone sh tests/both.sh accounts node ../signing-in.mjs ;;
        passkeys) built command && alone node tests/passkeys.mjs bin/maratus ;;
        story) program story && "$bin/story" ;;
        fields) program fields && alone node tests/fields.mjs "$bin/fields" ;;
        connection) program connection ;;
        assets) program assets && uv run tests/assets.py "$bin/assets" ;;
        counter) program counter ;;
        live) built counter && alone node tests/live.mjs "$bin/counter" ;;
        floods) built counter && alone node tests/floods.mjs "$bin/counter" ;;
        downloads) program downloads && alone node tests/downloads.mjs "$bin/downloads" ;;
        site) built command && uv run tests/site.py bin/maratus plain ;;
        code) built command && alone uv run tests/site.py bin/maratus code ;;
        messages) built command && alone uv run tests/messages.py bin/maratus ;;
        browser) built command && built counter && alone node tests/browser.mjs bin/maratus "$bin/counter" ;;
        slides) built command && built maratus-slides && alone uv run tests/slides.py bin/maratus ;;
        data) built command && alone sh tests/both.sh data ;;
        refuse) built command && alone sh -c "cd tests/refuse && maratus build" ;;
        schema) built command && alone node tests/schema.mjs bin/maratus ;;
        guides) built command && built maratus-slides && alone node tests/guides.mjs bin/maratus "$bin/guides" ;;
        *) echo "there's no test called $1" >&2 && return 2 ;;
    esac
}

# Several tests use the same programs, so they wait until each has been built once.
built() {
    until [ -f "$bin/$1.result" ]; do sleep 0.2; done
    grep -q passed "$bin/$1.result" || { cat "$bin/$1.log" && return 1; }
}

# Run a test in the background, with a log and a result. One that ends with 77 can't run here.
begun=$(date +%s)
start() {
    {
        result=passed
        run "$1" >"$bin/$1.log" 2>&1 || { [ $? = 77 ] && result=skipped || result=failed; }
        echo $result >"$bin/$1.result"
        echo "$1: $result after $(($(date +%s) - begun)) s"
        # Every check that failed, and what the test said last
        [ $result = passed ] || { grep "^FAIL" "$bin/$1.log" || :; tail -40 "$bin/$1.log"; }
    } &
}

programs="parts system arriving markdown highlight form uploads accounts signing-in story connection assets site code messages data refuse schema"
pages="decks fields live floods downloads browser passkeys slides"
# shellcheck disable=SC2086 # one word for each part
case "$*" in
    '') set -- $programs $pages ;;
    programs) set -- $programs ;;
    pages) set -- $pages ;;
esac
rm -f "$bin/command.result" "$bin/maratus-slides.result" "$bin/counter.result"
case " $* " in *" site "* | *" code "* | *" messages "* | *" signing-in "* | *" browser "* | *" passkeys "* | *" slides "* | *" data "* | *" refuse "* | *" schema "* | *" guides "*) start command ;; esac
case " $* " in *" slides "* | *" guides "*) start maratus-slides ;; esac
case " $* " in *" live "* | *" floods "* | *" browser "*) start counter ;; esac
# The programs don't depend on each other, so they build at the same time.
for name in "$@"; do start "$name"; done
wait
failed=0
for name in "$@"; do
    [ "$(cat "$bin/$name.result")" != failed ] || { echo "$name failed: see $bin/$name.log" && failed=1; }
done
if [ "${RELEASE:-}" = 1 ]; then
    # A write to a constant ends a program, and the tests only see that if they get there.
    set -- "$@" counter maratus maratus-slides
    for name; do
        shift
        program=${MARATUS_CACHE:-build}/$name/$name.ll
        [ ! -f "$program" ] || set -- "$@" "$program"
    done
    uv run tools/constants.py "$@" || failed=1
fi
exit $failed
