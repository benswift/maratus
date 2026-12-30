#!/bin/sh
# Compile the tree-sitter parser for Cinch into an archive: native.sh CLANG FOLDER ARCHIVE
#
# The source of the parser is generated from the grammar with `upstream/setup.sh`.
set -eu
clang=$1 folder=$2 archive=$3
here=$(cd "$(dirname "$0")/.." && pwd)
cinch=$here/../../upstream/tree-sitter-cinch
library=$here/vendor/tree-sitter
stamp=$( (cksum "$here/tools/native.sh" "$cinch/.stamp"; "$clang" --version) | cksum)
[ "$(cat "$folder/stamp" 2>/dev/null || true)" != "$stamp" ] || [ ! -e "$archive" ] || exit 0

mkdir -p "$folder"
rm -f "$folder"/*.o "$archive"
"$clang" -O2 -w -std=gnu11 -D_DEFAULT_SOURCE -I"$library/include" -I"$library/src" -c "$library/src/lib.c" -o "$folder/library.o" &
"$clang" -O2 -w -I"$cinch/src" -c "$cinch/src/scanner.c" -o "$folder/scanner.o" &
"$clang" -O2 -w -I"$cinch/src" -c "$cinch/src/parser.c" -o "$folder/parser.o"
wait
ar rcs "$archive" "$folder/library.o" "$folder/scanner.o" "$folder/parser.o"
echo "$stamp" >"$folder/stamp"
