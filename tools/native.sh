#!/bin/sh
# Compile the parsers for Markdown and YAML in `vendor` into one archive:
# native.sh CLANG FOLDER ARCHIVE
# The linker only takes what a program uses. It also makes the modules of made.sh, because every
# build starts here.
set -eu
clang=$1 folder=$2 archive=$3
here=$(cd "$(dirname "$0")/.." && pwd)
cmark=$here/vendor/cmark-gfm
yaml=$here/vendor/libyaml
sh "$here/tools/made.sh"
stamp=$( (find "$here/vendor" "$here/tools/native.sh" -type f -exec cksum {} + | sort; "$clang" --version) | cksum)
[ "$(cat "$folder/stamp" 2>/dev/null || true)" != "$stamp" ] || [ ! -e "$archive" ] || exit 0

mkdir -p "$folder"
rm -f "$folder"/*.o "$archive"
compile() {
    object=$folder/$(basename "$(dirname "$1")")-$(basename "$1" .c).o
    file=$1
    shift
    "$clang" -O2 "$@" -c "$file" -o "$object" &
    jobs="$jobs $!"
}
jobs=
for file in "$cmark"/src/*.c "$cmark"/extensions/*.c; do
    compile "$file" -w -DCMARK_GFM_STATIC_DEFINE -DCMARK_GFM_EXTENSIONS_STATIC_DEFINE -I"$cmark/src" -I"$cmark/extensions"
done
for file in "$yaml"/src/*.c; do
    compile "$file" -w -DYAML_DECLARE_STATIC -DYAML_VERSION_MAJOR=0 -DYAML_VERSION_MINOR=2 -DYAML_VERSION_PATCH=5 \
        -DYAML_VERSION_STRING='"0.2.5"' -I"$yaml/include" -I"$yaml/src"
done
for job in $jobs; do wait "$job"; done
ar rcs "$archive" "$folder"/*.o
echo "$stamp" >"$folder/stamp"
