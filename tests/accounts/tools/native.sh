#!/bin/sh
# Compile SQLite for this program: native.sh CLANG FOLDER. There's no archive, because the project
# doesn't contain any C.
set -eu
sh ../../tools/sqlite.sh "$1" "$2"
