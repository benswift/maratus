#!/bin/sh
# Write a Cinch module with the tables and statements of a project: schema.sh [--check]
#
# In the project's folder it reads the migrations of its databases and statements.sql, and writes
# src/schema.cinch. packages/schema does that, and asks a new PostgreSQL server if the project has
# migrations for one. `maratus schema` runs this.
set -eu
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
tool=$here/../packages/schema/build/dev/maratus-schema
[ -d migrations/postgres ] || exec "$tool" "$@"
exec sh "$here/postgres.sh" run "$tool" "$@"
