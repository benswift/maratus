#!/bin/sh
# Compile the framework, and what it imports, into one library. Builds for development link it
# until a source of the framework changes, so they only compile the project itself. A release
# compiles everything as one program.
#
#     tools/library.sh             make it, which takes about two minutes, unless it's new enough
#     tools/library.sh --folder    only say where it is, or nothing if it isn't new enough
#
# Without our patches to the compiler (upstream/toolchain.sh) there's none.
# shellcheck disable=SC2046,SC2086 # lists of modules, with one word for each
set -eu
cd "$(dirname "$0")/.."
[ ! -L "$CINCH_HOME/seed" ] || exit 0
[ "${1:-}" = --folder ] || sh tools/made.sh
# src/maratus/build.cinch looks for it here, and only goes by the times of the files. This also
# finds that they're the same as before, as after a visit to another branch.
library=$PWD/.local/library/$(basename "$CINCH_HOME")
sources() { find -L src upstream/cinch-sqlite/src tools/library.sh -type f | LC_ALL=C sort; }
if [ -f "$library/library.o" ]; then
    newer=$(find -L src upstream/cinch-sqlite/src -newer "$library/started" -print | head -1)
    if [ -n "$newer" ] && [ "$(sources | xargs cksum)" = "$(cat "$library/started")" ]; then
        touch "$library/started"
        newer=
    fi
    if [ -z "$newer" ]; then
        [ "${1:-}" != --folder ] || echo "$library"
        exit 0
    fi
fi
[ "${1:-}" != --folder ] || exit 0

# A package can't have a module with rules for the compiler, nor a function that takes one for
# any region. A program compiles these itself, if it uses them.
apart=' maratus/data/open maratus/data/postgres maratus/data/sqlite maratus/testing/postgres maratus/testing/sqlite '
apart="$apart meta/ast meta/compiler meta/derive meta/derive/eq "

cinch=$CINCH_HOME/seed/target/release/cinch
work=$library.$$
trap 'rm -rf "$work"' EXIT
root=$work/root
new=$work/new
mkdir -p "$root" "$new/build"
sources | xargs cksum >"$new/started"
for entry in src/* "$CINCH_HOME"/packages/web/src/* upstream/cinch-sqlite/src/*; do
    ln -s "$(cd "$(dirname "$entry")" && pwd)/$(basename "$entry")" "$root/"
done
printf 'schema = 2\nname = "maratus/build"\nversion = "0.0.0"\nmodules = [{ path = "main.cinch" }]\n' >"$root/package.toml"

# program MODULE...: one that imports these
program() {
    for module in "$@"; do echo "import $module as $(echo "$module" | tr / -)"; done
    printf '\nmain: Int\nmain = 0\n'
}
# wanted MODULE...: those that belong into the library. The compiler also lists some that have no
# source.
wanted() {
    for module in "$@"; do
        case "$apart" in *" $module "*) continue ;; esac
        [ ! -f "$root/$module.cinch" ] && [ ! -f "$CINCH_HOME/packages/stdlib/$module.cinch" ] || echo "$module"
    done
}
# compiler WORD...: run the compiler in the folder with the sources
compiler() {
    (cd "$root" && "$cinch" "$@" --no-specialise-arguments) >"$work/said" 2>&1 || { cat "$work/said" >&2 && return 1; }
}

ours=$(cd src && find . -name '*.cinch' | sed 's|^\./||; s|\.cinch$||' | sort)
sqlite=$(sed -n 's|^import \(sqlite/[a-z]*\) .*|\1|p' src/maratus/data/sqlite.cinch | sort -u)
program $(wanted $ours) $sqlite >"$root/main.cinch"
compiler check main.cinch
# The compiler has written down what those import. Some of its own library is compiled already.
sed -n 's/^module //p' "$("$cinch" base-artifact)/published" >"$work/there"
all=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).modules.map((one) => one.module).join("\n")' \
    "$root/build/main.manifest.json")
modules=$(wanted $(echo "$all" | grep -vxF -f "$work/there" -e main -e prelude))

program $modules | sed 's/^main: .*/marker: Unit -> Unit/; s/^main = .*/marker unit = unit/' >"$root/library.cinch"
compiler emit-object library.cinch -o "$new/library.o" --opt-level 0 $(printf ' --package-module %s' $modules)
rm -f "$new/library.ll"
{
    printf 'name = "maratus/library"\nversion = "0.1.0"\n'
    for module in $modules; do printf '\n[[modules]]\nname = "%s"\npath = "%s.cinch"\n' "$module" "$module"; done
} >"$new/package.toml"

# If a program can't use it, builds go on without one.
mkdir -p "$root/vendor/maratus/library"
ln -s "$new" "$root/vendor/maratus/library/0.1.0"
compiler check main.cinch || { echo "Builds go on without a library" && exit 0; }
rm -rf "$library"
mv "$new" "$library"
# There's one for each version of the compiler, with 170 MB.
find "$(dirname "$library")" -mindepth 1 -maxdepth 1 -type d ! -path "$library" -mtime +14 -exec rm -rf {} +
