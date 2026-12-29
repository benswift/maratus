#!/bin/sh
# SQLite for this program: native.sh CLANG FOLDER. It has no C of its own, so there's no archive.
set -eu
sh ../../tools/sqlite.sh "$1" "$2"
