#!/bin/sh
# Build and run the framework's tests: tests/run.sh [NAME]... With RELEASE=1, their programs are
# built as for a release.
# They are parts, system, arriving, markdown, decks, highlight, form, uploads, story, fields,
# connection, assets, live, floods, downloads, site, code, browser, slides, data, refuse and schema.
# Without a name, all of them run. guides does what the guides say, and only runs by its name.
# data, schema and guides run PostgreSQL servers of their own. browser, decks, fields, slides and
# guides need a Chrome, which CHROME can name. browser, decks and fields also use a Firefox if
# there's one. JOBS is how many of the programs are compiled at the same time, one for each
# processor but 12 at most unless it's set. Each takes 1 GB of memory. With fewer than 12
# processors, tests that measure, use a browser or compile by themselves run one at a time.
set -eu
cd "$(dirname "$0")/.."
bin=${MARATUS_CACHE:-$PWD/build}/tests
mkdir -p "$bin"

# A pipe with a line for each job. A compile takes one out, and puts it back at the end.
processors=$(getconf _NPROCESSORS_ONLN)
jobs=${JOBS:-$((processors < 12 ? processors : 12))}
pipe=$(mktemp -d "$bin/jobs.XXXXXX")
mkfifo "$pipe/jobs"
exec 3<>"$pipe/jobs"
rm -r "$pipe"
give() { for _ in $(seq "$1"); do echo >&3; done; }
take() { for _ in $(seq "$1"); do read -r _ <&3; done; }
give "$jobs"

program() {
    take 1
    status=0
    sh tools/build.sh "tests/programs/$1.cinch" "$bin/$1" || status=$?
    give 1
    return $status
}

# A folder that only one test can make at a time
rm -rf "$bin/alone"
alone() {
    if [ "$processors" -ge 12 ]; then
        "$@"
        return
    fi
    until mkdir "$bin/alone" 2>/dev/null; do sleep 0.5; done
    take "$jobs"
    status=0
    "$@" || status=$?
    give "$jobs"
    rmdir "$bin/alone"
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
        browser) built command && built counter && alone node tests/browser.mjs bin/maratus "$bin/counter" ;;
        slides) built command && built maratus-slides && alone uv run tests/slides.py bin/maratus ;;
        data) built command && alone sh tests/data/run.sh ;;
        refuse) built command && alone sh -c "cd tests/refuse && maratus build" ;;
        schema) alone node tests/schema.mjs ;;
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
    } &
}

[ $# -gt 0 ] || set -- parts system arriving markdown decks highlight form uploads story fields connection assets live floods downloads site code browser slides data refuse schema
rm -f "$bin/command.result" "$bin/maratus-slides.result" "$bin/counter.result"
case " $* " in *" site "* | *" code "* | *" browser "* | *" slides "* | *" data "* | *" refuse "* | *" guides "*) start command ;; esac
case " $* " in *" slides "* | *" guides "*) start maratus-slides ;; esac
case " $* " in *" live "* | *" floods "* | *" browser "*) start counter ;; esac
# The programs don't depend on each other, so they build at the same time.
for name in "$@"; do start "$name"; done
wait
failed=0
for name in "$@"; do
    result=$(cat "$bin/$name.result")
    [ "$result" = passed ] || { echo && echo "$name: $result" && tail -40 "$bin/$name.log"; }
    [ "$result" != failed ] || failed=1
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
