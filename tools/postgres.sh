#!/bin/sh
# A PostgreSQL server for tests and for trying things, which only listens on a Unix socket.
#
#     postgres.sh run COMMAND...    a new and empty one for this command, gone when it ends
#     postgres.sh start FOLDER      one that stays, with its data in this folder
#     postgres.sh stop FOLDER
#
# The command finds the socket in $POSTGRES_SOCKET and the server's data in $POSTGRES_DATA.
# `start` prints the socket. The user is admin, without a password.
set -eu

local=$(cd "$(dirname "$0")/../.." && pwd)/.local
bin=${POSTGRES_BIN:-$(mise where postgres@17.11)/bin}

create() {
    "$bin/initdb" -D "$1/data" -U admin --auth=trust --no-locale -E UTF8 --no-sync >"$1/initdb.log" 2>&1 || {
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
    *) sed -n '2,9s/^# \{0,1\}//p' "$0" >&2 && exit 64 ;;
esac
