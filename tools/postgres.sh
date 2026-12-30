#!/bin/sh
# maratus postgres run COMMAND...
#   starts a new and empty PostgreSQL server for this command, which is gone when it ends
# maratus postgres start FOLDER
#   starts one that keeps its data in this folder, and prints its socket
# maratus postgres stop FOLDER
#
# The server only listens on a Unix socket, which the command finds in $POSTGRES_SOCKET. Its
# data is in $POSTGRES_DATA. The user is admin, without a password. $POSTGRES_INITDB_ARGS can
# have more options for initdb.
set -eu

local=$(cd "$(dirname "$0")/.." && pwd)/.local
bin=${POSTGRES_BIN:-$(mise where postgres@17.11)/bin}

create() {
    # shellcheck disable=SC2086 # one word for each option
    "$bin/initdb" -D "$1/data" -U admin --auth=trust --no-locale -E UTF8 --no-sync ${POSTGRES_INITDB_ARGS:-} >"$1/initdb.log" 2>&1 || {
        cat "$1/initdb.log" >&2
        return 1
    }
}

# A socket's path can only have about 100 characters, so it's in the outer folder.
start() {
    "$bin/pg_ctl" -D "$1/data" -l "$1/server.log" -o "-k $1 -c listen_addresses= $2" -w start >/dev/null || {
        tail -20 "$1/server.log" >&2
        return 1
    }
}

help() { sed -n '2,10s/^# \{0,1\}//p' "$0"; }

stop() { "$bin/pg_ctl" -D "$1/data" -m "$2" -w stop >/dev/null; }

case "${1:-}" in
    run)
        shift
        mkdir -p "$local"
        folder=$(mktemp -d "$local/pg.XXXXXX")
        trap 'stop "$folder" immediate 2>/dev/null || true; rm -rf "$folder"' EXIT
        trap 'exit 130' INT TERM
        create "$folder"
        start "$folder" "-c fsync=off"
        POSTGRES_BIN=$bin POSTGRES_SOCKET=$folder/.s.PGSQL.5432 POSTGRES_DATA=$folder/data "$@"
        ;;
    start)
        folder=${2:?which folder}
        mkdir -p "$folder"
        folder=$(cd "$folder" && pwd)
        [ -d "$folder/data" ] || create "$folder"
        start "$folder" ""
        echo "$folder/.s.PGSQL.5432"
        ;;
    stop) stop "${2:?which folder}" fast ;;
    --help) help ;;
    *) help >&2 && exit 64 ;;
esac
