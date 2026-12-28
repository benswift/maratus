#!/bin/sh
# Check `cinchweb/data` on SQLite and on PostgreSQL, both at the same time.
set -eu
cd "$(dirname "$0")"
cinchweb build
program=$PWD/build/dev/data-tests
folder=$(mktemp -d build/run.XXXXXX)
trap 'rm -rf "$folder"' EXIT

# on ENGINE COMMAND...: run it, and leave the result beside its output
on() {
    log=$folder/$1
    shift
    if "$@" >"$log.log" 2>&1; then echo passed >"$log.result"; else echo failed >"$log.result"; fi
}
on sqlite "$program" sqlite "$folder" &
# shellcheck disable=SC2016 # the inner shell has the values
on postgres sh ../../tools/postgres.sh run sh -c '"$0" postgres "$POSTGRES_SOCKET" "$POSTGRES_DATA"' "$program" &
wait
for engine in sqlite postgres; do
    echo "$engine: $(cat "$folder/$engine.result")"
    sed 's/^/  /' "$folder/$engine.log"
done
! grep -q failed "$folder"/*.result
