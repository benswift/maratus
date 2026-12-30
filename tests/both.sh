#!/bin/sh
# Build a test project, and run it on SQLite and on PostgreSQL at the same time:
#
#     tests/both.sh PROJECT [COMMAND]...
#
# The command gets the program, `sqlite` and a folder for the database, or the program,
# `postgres`, the folder of the server's socket and that of its data. Without a command, the
# program gets the rest. With RELEASE=1, it's built as for a release.
set -eu
cd "$(dirname "$0")/$1"
if [ "${RELEASE:-}" = 1 ]; then
    program=$PWD/build/release/$1-tests
    maratus build --release
else
    program=$PWD/build/dev/$1-tests
    maratus build
fi
shift
folder=$(mktemp -d build/run.XXXXXX)
trap 'rm -rf "$folder"' EXIT

# on ENGINE COMMAND...: run it, and leave the result beside its output
on() {
    log=$folder/$1
    shift
    if "$@" >"$log.log" 2>&1; then echo passed >"$log.result"; else echo failed >"$log.result"; fi
}
on sqlite "$@" "$program" sqlite "$folder" &
# Most databases have a locale. There, `lower` also changes letters that SQLite's leaves alone.
export POSTGRES_INITDB_ARGS='--locale-provider=builtin --builtin-locale=C.UTF-8'
# shellcheck disable=SC2016 # the inner shell has the values
on postgres sh ../../tools/postgres.sh run sh -c '"$@" postgres "$POSTGRES_SOCKET" "$POSTGRES_DATA"' - "$@" "$program" &
wait
for engine in sqlite postgres; do
    echo "$engine: $(cat "$folder/$engine.result")"
    sed 's/^/  /' "$folder/$engine.log"
done
! grep -q failed "$folder"/*.result
