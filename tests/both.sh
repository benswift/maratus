#!/bin/sh
# Build a test project, and run it on SQLite and on PostgreSQL in parallel:
#
#     tests/both.sh PROJECT [COMMAND]...
#
# The arguments of the command are the program, `sqlite` and a folder for the database, or the
# program, `postgres`, the folder of the server's socket and the data folder of the server. Without
# a command, the program is run with the other arguments. With RELEASE=1, the program is a release.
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

# on ENGINE COMMAND...: run a command, and store the result next to the output
on() {
    log=$folder/$1
    shift
    if "$@" >"$log.log" 2>&1; then echo passed >"$log.result"; else echo failed >"$log.result"; fi
}
on sqlite "$@" "$program" sqlite "$folder" &
# Most databases have a locale, in which `lower` also applies to letters that are unchanged on
# SQLite.
export POSTGRES_INITDB_ARGS='--locale-provider=builtin --builtin-locale=C.UTF-8'
# shellcheck disable=SC2016 # the inner shell has the values
on postgres sh ../../tools/postgres.sh run sh -c '"$@" postgres "$POSTGRES_SOCKET" "$POSTGRES_DATA"' - "$@" "$program" &
wait
for engine in sqlite postgres; do
    echo "$engine: $(cat "$folder/$engine.result")"
    sed 's/^/  /' "$folder/$engine.log"
done
! grep -q failed "$folder"/*.result
