#!/bin/sh
# SQLite for this program: native.sh CLANG FOLDER ARCHIVE. It has no C of its own.
set -eu
sh ../../cinchweb/tools/sqlite.sh "$1" "$2"
[ -e "$3" ] || ar rcs "$3"
