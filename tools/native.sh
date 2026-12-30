#!/bin/sh
# Compile the C libraries in `vendor` into one archive:
# native.sh CLANG FOLDER ARCHIVE
# Only the functions that are used in a program are linked. The modules of made.sh are also generated
# here, because this is part of every build.
set -eu
clang=$1 folder=$2 archive=$3
here=$(cd "$(dirname "$0")/.." && pwd)
cmark=$here/vendor/cmark-gfm
yaml=$here/vendor/libyaml
argon2=$here/vendor/argon2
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
# `opt` is the version of `ref` for processors with SSE2.
case $(uname -m) in x86_64) fill=opt ;; *) fill=ref ;; esac
for file in argon2 core encoding blake2/blake2b $fill; do
    compile "$argon2/src/$file.c" -w -DARGON2_NO_THREADS -I"$argon2/include" -I"$argon2/src"
done
for job in $jobs; do wait "$job"; done
ar rcs "$archive" "$folder"/*.o
echo "$stamp" >"$folder/stamp"
