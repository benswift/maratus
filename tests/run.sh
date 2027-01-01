#!/bin/sh
# Build and run the tests of the framework: tests/run.sh [NAME]... With RELEASE=1, the test programs
# are releases. The names are library, parts, system, arriving, markdown, highlight, form, uploads,
# accounts, signing-in, passkeys, story, fields, components, connection, assets, live, floods,
# downloads, site, code, messages, browser, data, refuse, schema and examples, which are those in
# the comments and guides of the framework. Without a name, all of these are run. `pages` stands for
# all tests with connections or browsers, and `programs` for the others. `slides` stands for the
# tests of packages/slides: decks, talks and printing. guides is the test of the instructions in the
# guides. These are only run if they're named. With `command`, `counter` or `docs`, a program is
# built that other tests also use. With `library`, the library for development builds is compiled if
# it isn't up to date, which takes two minutes. For data, signing-in, schema and guides, separate
# PostgreSQL servers are started. Chrome is required for browser, passkeys, decks, fields,
# components, printing and guides, and can be set with CHROME. browser, passkeys, decks, fields and
# components are also run in Firefox if it's installed. JOBS is the number of programs that are
# compiled in parallel. By default, this is one for each processor and for each 3 GB of memory, but
# at most 12. With fewer than 12, tests with measurements, a browser or their own compilation run
# one after the other.
set -eu
cd "$(dirname "$0")/.."
bin=${MARATUS_CACHE:-$PWD/build}/tests
mkdir -p "$bin"

# A pipe with a line for each job. One line is read before compiling a program, and written back at
# the end. The other pipe contains a single line, for tests that run alone. This isn't possible with
# a folder: with mkdir in Ubuntu 26.04, two processes can both create the same one.
processors=$(getconf _NPROCESSORS_ONLN)
# Compiling a program takes 2 GB, in addition to the programs that are started by the tests. The
# first command is for macOS.
memory=$(sysctl -n hw.memsize 2>/dev/null || awk '/^MemTotal/ { printf "%.0f", $2 * 1024 }' /proc/meminfo)
most=$((memory < 6000000000 ? 1 : memory / 3000000000))
[ "$most" -le 12 ] || most=12
jobs=${JOBS:-$((processors < most ? processors : most))}
# For tests that compile several programs themselves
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
        docs) built command && sh -c "cd packages/docs && ../../bin/maratus build" ;;
        # All other tests also pass without the library, but every development build takes longer.
        library)
            sh tools/library.sh
            [ -n "$(sh tools/library.sh --folder)" ] || { echo "No program can use the library" && return 1; }
            ;;
        # These also fail if some memory was never freed at the end of the program.
        parts | arriving | form | story) program "$1" && CINCH_LEAK_CHECK=1 "$bin/$1" ;;
        system) program system && uv run tests/system.py "$bin/system" ;;
        markdown) program markdown && uv run tests/markdown.py "$bin/markdown" && uv run tests/writing.py "$bin/markdown" ;;
        highlight) program highlight && uv run tests/highlight.py "$bin/highlight" ;;
        uploads) program uploads && rm -rf "${bin:?}/kept" && "$bin/uploads" "$bin/kept" ;;
        accounts) program accounts && node tests/accounts.mjs "$bin/accounts" ;;
        signing-in) built command && alone sh -c "sh tests/both.sh accounts node ../signing-in.mjs && sh tests/both.sh accounts node ../atproto.mjs" ;;
        passkeys) built command && alone node tests/passkeys.mjs bin/maratus ;;
        fields) program fields && alone node tests/fields.mjs "$bin/fields" ;;
        components) program components && alone node tests/components.mjs "$bin/components" ;;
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
        data) built command && alone env CINCH_LEAK_CHECK=1 sh tests/both.sh data ;;
        refuse) built command && alone sh -c "cd tests/refuse && maratus build" ;;
        examples) built docs && alone packages/docs/build/dev/maratus-docs check . ;;
        schema) built command && alone node tests/schema.mjs bin/maratus ;;
        decks) built command && alone sh -c "cd packages/slides && maratus test decks && node tests/decks.mjs build/tests/decks '$bin/talks'" ;;
        talks) built command && alone uv run packages/slides/tests/site.py bin/maratus ;;
        printing) built command && alone uv run packages/slides/tests/command.py bin/maratus ;;
        guides) built docs && alone node tests/guides.mjs bin/maratus "$bin/guides" ;;
        *) echo "there's no test called $1" >&2 && return 2 ;;
    esac
}

# Some programs are used in several tests, so these wait until each program has been built once.
built() {
    until [ -f "$bin/$1.result" ]; do sleep 0.2; done
    grep -q passed "$bin/$1.result" || { cat "$bin/$1.log" && return 1; }
}

# Run a test in the background, with a log and a result, unless it's been started already. The exit
# status 77 means that the test isn't possible on this computer.
begun=$(date +%s)
started=
start() {
    case " $started " in *" $1 "*) return ;; esac
    started="$started $1"
    {
        result=passed
        run "$1" >"$bin/$1.log" 2>&1 || { [ $? = 77 ] && result=skipped || result=failed; }
        echo $result >"$bin/$1.result"
        echo "$1: $result after $(($(date +%s) - begun)) s"
        # Each failed check, and the end of the output
        [ $result = passed ] || { grep "^FAIL" "$bin/$1.log" || :; tail -40 "$bin/$1.log"; }
    } &
}

programs="library parts system arriving markdown highlight form uploads accounts signing-in story connection assets site code messages data refuse schema examples"
pages="fields components live floods downloads browser passkeys"
slides="decks talks printing"
[ $# -gt 0 ] || set -- programs pages
# shellcheck disable=SC2086 # one word for each part
for name; do
    shift
    case "$name" in
        programs) set -- "$@" $programs ;;
        pages) set -- "$@" $pages ;;
        slides) set -- "$@" $slides ;;
        *) set -- "$@" "$name" ;;
    esac
done
rm -f "$bin/command.result" "$bin/counter.result" "$bin/docs.result"
case " $* " in *" site "* | *" code "* | *" messages "* | *" signing-in "* | *" browser "* | *" passkeys "* | *" decks "* | *" talks "* | *" printing "* | *" data "* | *" refuse "* | *" schema "* | *" examples "* | *" guides "*) start command ;; esac
case " $* " in *" examples "* | *" guides "*) start docs ;; esac
case " $* " in *" live "* | *" floods "* | *" browser "*) start counter ;; esac
# The programs don't depend on each other, so they're built in parallel.
for name in "$@"; do start "$name"; done
wait
failed=0
for name in "$@"; do
    [ "$(cat "$bin/$name.result")" != failed ] || { echo "$name failed: see $bin/$name.log" && failed=1; }
done
exit $failed
