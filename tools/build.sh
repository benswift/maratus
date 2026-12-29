#!/bin/sh
# Build one of the framework's own programs: its command line, which can't build itself, and
# its tests. Projects use `maratus build`.
#
#     tools/build.sh PROGRAM.cinch OUTPUT [OPTION]...
#
# If the program is called main.cinch, the modules beside it belong to it. Options go to the
# compiler. CINCH_HOME is the compiler's checkout. With RELEASE=1, it's built
# like `maratus build --release`, and else it links the library of tools/library.sh, if there's
# one. If nothing that the program is made of has changed, there's nothing to do.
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
[ "${RELEASE:-}" != 1 ] || { export CINCH_BASE_ARTIFACT=0 && set -- --opt-level 3 "$@"; }
made="$main $CINCH_HOME $*"
beside=$main
[ "$(basename "$main")" != main.cinch ] || beside=$(dirname "$main")

if [ -x "$output" ] && [ "$(cat "$work/made" 2>/dev/null)" = "$made" ] &&
    [ -z "$(find -L "$beside" package.toml src vendor client tools -newer "$output" -print | head -1)" ]; then
    exit 0
fi

# The compiler finds modules beside the program, so they're all linked there.
rm -rf "$root"
mkdir -p "$root" "$work/native"
for entry in src/* "$CINCH_HOME"/packages/web/src/*; do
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
"$CINCH_HOME/seed/target/release/cinch" build "$root/main.cinch" --no-specialise-arguments \
    --native-object "$work/native.a" -o "$work/$name" "$@"
mkdir -p "$(dirname "$output")"
mv "$work/$name" "$output"
echo "$made" >"$work/made"
