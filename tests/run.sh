#!/bin/sh
# Build and run the framework's tests: tests/run.sh [NAME]... With RELEASE=1, their programs are
# built as for a release.
# They are parts, system, arriving, markdown, decks, highlight, form, uploads, story, fields,
# connection, assets, live, floods, downloads, site, code, browser, slides, data, refuse and schema.
# Without a name, all of them run. guides does what the guides say, and only runs by its name.
# data, schema and guides run PostgreSQL servers of their own. browser, decks, fields, slides and
# guides need a Chrome, which CHROME can name. browser, decks and fields also use a Firefox if
# there's one.
set -eu
cd "$(dirname "$0")/.."
bin=${CINCHWEB_CACHE:-$PWD/build}/tests
mkdir -p "$bin"

program() { sh tools/build.sh "tests/programs/$1.cinch" "$bin/$1"; }

run() {
    case "$1" in
        command) sh tools/build.sh command/main.cinch bin/cinchweb ;;
        cinchweb-slides) sh tools/build.sh command/slides.cinch bin/cinchweb-slides ;;
        parts) program parts && "$bin/parts" ;;
        system) program system && uv run tests/system.py "$bin/system" ;;
        arriving) program arriving && "$bin/arriving" ;;
        markdown) program markdown && uv run tests/markdown.py "$bin/markdown" ;;
        decks) program decks && "$bin/decks" && node tests/decks.mjs "$bin/decks" "$bin/talks" ;;
        highlight) program highlight && uv run tests/highlight.py "$bin/highlight" ;;
        form) program form && "$bin/form" ;;
        uploads) program uploads && rm -rf "${bin:?}/kept" && "$bin/uploads" "$bin/kept" ;;
        story) program story && "$bin/story" ;;
        fields) program fields && node tests/fields.mjs "$bin/fields" ;;
        connection) program connection ;;
        assets) program assets && uv run tests/assets.py "$bin/assets" ;;
        counter) program counter ;;
        live) built counter && node tests/live.mjs "$bin/counter" ;;
        floods) built counter && node tests/floods.mjs "$bin/counter" ;;
        downloads) program downloads && node tests/downloads.mjs "$bin/downloads" ;;
        site) built command && uv run tests/site.py bin/cinchweb plain ;;
        code) built command && uv run tests/site.py bin/cinchweb code ;;
        browser) built command && built counter && node tests/browser.mjs bin/cinchweb "$bin/counter" ;;
        slides) built command && built cinchweb-slides && uv run tests/slides.py bin/cinchweb ;;
        data) built command && sh tests/data/run.sh ;;
        refuse) built command && (cd tests/refuse && cinchweb build) ;;
        schema) node tests/schema.mjs ;;
        guides) built command && built cinchweb-slides && node tests/guides.mjs bin/cinchweb "$bin/guides" ;;
        *) echo "there's no test called $1" >&2 && return 2 ;;
    esac
}

# Several tests use the same programs, so they wait until each has been built once.
built() {
    until [ -f "$bin/$1.result" ]; do sleep 0.2; done
    grep -q passed "$bin/$1.result" || { cat "$bin/$1.log" && return 1; }
}

# Run a test in the background, with a log and a result. One that ends with 77 can't run here.
start() {
    {
        result=passed
        run "$1" >"$bin/$1.log" 2>&1 || { [ $? = 77 ] && result=skipped || result=failed; }
        echo $result >"$bin/$1.result"
    } &
}

[ $# -gt 0 ] || set -- parts system arriving markdown decks highlight form uploads story fields connection assets live floods downloads site code browser slides data refuse schema
rm -f "$bin/command.result" "$bin/cinchweb-slides.result" "$bin/counter.result"
case " $* " in *" site "* | *" code "* | *" browser "* | *" slides "* | *" data "* | *" refuse "* | *" guides "*) start command ;; esac
case " $* " in *" slides "* | *" guides "*) start cinchweb-slides ;; esac
case " $* " in *" live "* | *" floods "* | *" browser "*) start counter ;; esac
# The programs don't depend on each other, so they build at the same time.
for name in "$@"; do start "$name"; done
wait
failed=0
for name in "$@"; do
    result=$(cat "$bin/$name.result")
    echo "$name: $result"
    [ "$result" = passed ] || tail -40 "$bin/$name.log"
    [ "$result" != failed ] || failed=1
done
if [ "${RELEASE:-}" = 1 ]; then
    # A write to a constant ends a program, and the tests only see that if they get there.
    set -- "$@" counter cinchweb cinchweb-slides
    for name; do
        shift
        program=${CINCHWEB_CACHE:-build}/$name/$name.ll
        [ ! -f "$program" ] || set -- "$@" "$program"
    done
    uv run tools/constants.py "$@" || failed=1
fi
exit $failed
