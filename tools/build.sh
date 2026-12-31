#!/bin/sh
# Build a program of this repository: the command line itself, or a test. Projects are built with
# `maratus build` instead.
#
#     tools/build.sh PROGRAM.cinch OUTPUT [OPTION]...
#
# If the name of the file is main.cinch, the other modules in the folder are part of the program.
# The options are passed to the compiler, and CINCH_HOME is its checkout. With RELEASE=1, the
# program is built as with `maratus build --release`. Otherwise, it's linked with the library of
# tools/library.sh, if there is one. An existing program is only built again if a source file, the
# compiler or the options have changed.
set -eu
main=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
case $2 in /*) output=$2 ;; *) output=$PWD/$2 ;; esac
shift 2
cd "$(dirname "$0")/.."
name=$(basename "$output")
work=${MARATUS_CACHE:-build}/$name
root=$work/root
clang=$CINCH_HOME/../llvm/bin/clang
[ -x "$clang" ] || clang=clang
[ "${RELEASE:-}" != 1 ] || { export CINCH_BASE_ARTIFACT=0 && set -- --opt-level 3 --no-runtime-dispatch "$@"; }
made="$main $CINCH_HOME $*"
beside=$main
[ "$(basename "$main")" != main.cinch ] || beside=$(dirname "$main")

if [ -x "$output" ] && [ "$(cat "$work/made" 2>/dev/null)" = "$made" ] &&
    [ -z "$(find -L "$beside" package.toml src vendor client tools -newer "$output" -print | head -1)" ]; then
    exit 0
fi

# Imported modules have to be in the folder of the program, so there are links to all of them.
rm -rf "$root"
mkdir -p "$root" "$work/native"
for entry in src/*; do
    ln -s "$(cd "$(dirname "$entry")" && pwd)/$(basename "$entry")" "$root/"
done
if [ "$beside" = "$main" ]; then
    ln -s "$main" "$root/main.cinch"
else
    for entry in "$beside"/*.cinch; do ln -s "$entry" "$root/"; done
fi
printf 'schema = 2\nname = "maratus/build"\nversion = "0.0.0"\nmodules = [{ path = "main.cinch" }]\n' >"$root/package.toml"
library=$([ "${RELEASE:-}" = 1 ] || sh tools/library.sh --folder)
if [ -n "$library" ]; then
    mkdir -p "$root/vendor/maratus/library"
    ln -s "$library" "$root/vendor/maratus/library/0.1.0"
fi

sh tools/native.sh "$clang" "$work/native" "$work/native.a"
# The option for the compiler, which is also in check.sh, library.sh and src/maratus/build.cinch:
# workaround: closure-with-old-layout
# workaround: closure-passed-as-its-word
"$CINCH_HOME/seed/target/release/cinch" build "$root/main.cinch" --no-specialise-arguments \
    --native-object "$work/native.a" -o "$work/$name" "$@"
mkdir -p "$(dirname "$output")"
mv "$work/$name" "$output"
echo "$made" >"$work/made"
