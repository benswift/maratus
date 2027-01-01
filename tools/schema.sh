#!/bin/sh
# Generate a Cinch module with the tables and statements of a project:
#
#     schema.sh [--check|--if-changed]
#
# This is the command `maratus schema`, for a project in the current folder. src/schema.cinch is
# generated from the migrations and statements.sql with the program in packages/schema. If a
# PostgreSQL server is required, the exit status of that program is 75, and it's run again with a
# new server for the migrations. Under the names maratus-resource and maratus-history, this is
# `maratus resource` and `maratus history`, for which the same program is run.
set -eu
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
tool=$here/../packages/schema/build/dev/maratus-schema
unset POSTGRES_SOCKET
case "$0" in
    */maratus-resource) set -- resource "$@" ;;
    */maratus-history) set -- history "$@" ;;
esac
status=0
"$tool" "$@" || status=$?
[ "$status" = 75 ] || exit "$status"
exec sh "$here/postgres.sh" run "$tool" "$@"
