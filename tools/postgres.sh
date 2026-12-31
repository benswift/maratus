#!/bin/sh
# maratus postgres run COMMAND...
#   run a command with a new and empty PostgreSQL server, which is deleted afterwards
# maratus postgres start FOLDER
#   start a server with the data in this folder, and print the path of the socket
# maratus postgres stop FOLDER
#
# The server is only available on a Unix socket, and only to you. The command is run with the path
# of the socket in $POSTGRES_SOCKET, and that of the data in $POSTGRES_DATA. The user is admin,
# without a password. Additional options for initdb can be set in $POSTGRES_INITDB_ARGS.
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

# The path of a socket is limited to about 100 characters, so it's in the outer folder. There's no
# password, so other users of the computer aren't allowed to connect to it.
start() {
    "$bin/pg_ctl" -D "$1/data" -l "$1/server.log" \
        -o "-k $1 -c unix_socket_permissions=0700 -c listen_addresses= $2" -w start >/dev/null || {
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
