#!/bin/sh
# Write a Cinch module with the tables and statements of a project: schema.sh [--check|--if-changed]
#
# In the project's folder it reads the migrations of its databases and statements.sql, and writes
# src/schema.cinch. packages/schema does that, and ends with 75 if it needs a PostgreSQL server.
# That's always a new one, because the migrations run there. `maratus schema` runs this.
set -eu
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
tool=$here/../packages/schema/build/dev/maratus-schema
unset POSTGRES_SOCKET
status=0
"$tool" "$@" || status=$?
[ "$status" = 75 ] || exit "$status"
exec sh "$here/postgres.sh" run "$tool" "$@"
