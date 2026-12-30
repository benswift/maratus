#!/bin/sh
# Download the source of SQLite, and compile it into FOLDER/libsqlite3.a: sqlite.sh CLANG FOLDER
# The version and the options have to be the same as in cinch-sqlite, because the statements of a
# program are checked there.
set -eu
clang=$1 folder=$2
url=https://sqlite.org/2026/sqlite-autoconf-3550000.tar.gz
checksum=1d9c4569215c99f8e8e1c4a8aa405a89105de45bb1ce010a6bfba9dfa74049e8
options="-O2 -DSQLITE_ENABLE_COLUMN_METADATA -DSQLITE_ENABLE_FTS5 -DSQLITE_DQS=0
    -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_THREADSAFE=2 -DSQLITE_DEFAULT_MEMSTATUS=0"

stamp=$( (echo "$checksum $options"; "$clang" --version) | cksum)
[ "$(cat "$folder/stamp" 2>/dev/null || true)" != "$stamp" ] || [ ! -e "$folder/libsqlite3.a" ] || exit 0

mkdir -p "$folder"
source=$(mktemp -d "$folder/source.XXXXXX")
trap 'rm -rf "$source"' EXIT
curl -fsSL --max-time 120 -o "$source/sqlite.tar.gz" "$url"
if command -v sha256sum >/dev/null; then sum=sha256sum; else sum="shasum -a 256"; fi
[ "$($sum <"$source/sqlite.tar.gz" | cut -d ' ' -f 1)" = "$checksum" ] || {
    echo "the checksum of $url is different, so the file has changed" >&2
    exit 1
}
tar -xzf "$source/sqlite.tar.gz" -C "$source" --strip-components 1 sqlite-autoconf-3550000/sqlite3.c
# shellcheck disable=SC2086 # the options are words
"$clang" $options -c "$source/sqlite3.c" -o "$source/sqlite3.o"
ar rcs "$source/libsqlite3.a" "$source/sqlite3.o"
# Several builds can be at this step at the same time.
mv "$source/libsqlite3.a" "$folder/libsqlite3.a"
echo "$stamp" >"$folder/stamp"
