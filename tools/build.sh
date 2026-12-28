#!/bin/sh
# Build one of the framework's own programs: its command line, which can't build itself, and
# its tests. Projects use `cinchweb build`.
#
#     tools/build.sh PROGRAM.cinch OUTPUT [OPTION]...
#
# Options go to the compiler. CINCH_HOME is the compiler's checkout. With RELEASE=1, it's built
# like `cinchweb build --release`. If nothing that the program is made of has changed, there's
# nothing to do.
set -eu
main=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
case $2 in /*) output=$2 ;; *) output=$PWD/$2 ;; esac
shift 2
cd "$(dirname "$0")/.."
name=$(basename "$output")
work=${CINCHWEB_CACHE:-build}/$name
root=$work/root
clang=$CINCH_HOME/../llvm/bin/clang
[ -x "$clang" ] || clang=clang
[ "${RELEASE:-}" != 1 ] || { export CINCH_BASE_ARTIFACT=0 && set -- --opt-level 3 "$@"; }
made="$main $CINCH_HOME $*"

if [ -x "$output" ] && [ "$(cat "$work/made" 2>/dev/null)" = "$made" ] &&
    [ -z "$(find -L "$main" package.toml src vendor client tools ../upstream/cinch-web/src -newer "$output" -print | head -1)" ]; then
    exit 0
fi

# The compiler finds modules beside the program, so they're all linked there.
rm -rf "$root"
mkdir -p "$root" "$work/native"
for entry in src/* ../upstream/cinch-web/src/*; do
    ln -s "$(cd "$(dirname "$entry")" && pwd)/$(basename "$entry")" "$root/"
done
ln -s "$main" "$root/main.cinch"
printf 'schema = 2\nname = "cinchweb/build"\nversion = "0.0.0"\nmodules = [{ path = "main.cinch" }]\n' >"$root/package.toml"

sh tools/native.sh "$clang" "$work/native" "$work/native.a"
"$CINCH_HOME/seed/target/release/cinch" build "$root/main.cinch" --no-specialise-arguments \
    --native-object "$work/native.a" -o "$work/$name" "$@"
mkdir -p "$(dirname "$output")"
mv "$work/$name" "$output"
echo "$made" >"$work/made"
