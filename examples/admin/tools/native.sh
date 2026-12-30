#!/bin/sh
# Compile SQLite for this program: native.sh CLANG FOLDER. There's no other archive, because the
# project contains no C apart from SQLite.
set -eu
sh ../../tools/sqlite.sh "$1" "$2"
