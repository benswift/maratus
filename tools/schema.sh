#!/bin/sh
# Generate a Cinch module with the tables and statements of a project:
# schema.sh [--check|--if-changed]
#
# This is the command `maratus schema`, for a project in the current folder. The module is generated
# in packages/schema from the migrations and statements.sql. If a PostgreSQL server is required, the
# exit status of that program is 75, and it's run again with a new server for the migrations.
set -eu
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
tool=$here/../packages/schema/build/dev/maratus-schema
unset POSTGRES_SOCKET
status=0
"$tool" "$@" || status=$?
[ "$status" = 75 ] || exit "$status"
exec sh "$here/postgres.sh" run "$tool" "$@"
