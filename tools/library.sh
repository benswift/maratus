#!/bin/sh
# Compile the framework and its imports into a library. Development builds are linked with it as long
# as the sources of the framework are unchanged, so that only the project itself is compiled. In a
# release, everything is compiled as one program.
#
#     tools/library.sh             compile it if it isn't up to date, which takes about two minutes
#     tools/library.sh --folder    only print the path, or nothing if it isn't up to date
#
# There's no library without our patches to the compiler (upstream/toolchain.sh).
# shellcheck disable=SC2046,SC2086 # lists of modules, with one word for each
set -eu
cd "$(dirname "$0")/.."
[ ! -L "$CINCH_HOME/seed" ] || exit 0
sh tools/made.sh
# This path is also used in src/maratus/build.cinch, where only the modification times of the files
# are compared. Here, the library also remains valid if only the times have changed, such as after a
# switch to another branch and back.
library=$PWD/.local/library/$(basename "$CINCH_HOME")
sources() { find -L src upstream/cinch-sqlite/src tools/library.sh -type f | LC_ALL=C sort; }
if [ -f "$library/library.o" ]; then
    newer=$(find -L src upstream/cinch-sqlite/src tools/library.sh -newer "$library/started" -print | head -1)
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

# Modules with compile-time rules aren't supported in a package, nor are functions with a parameter
# that is a function for any region. The library's `effect/net` can't be used there either. These
# modules are compiled with each program that uses them.
#
# The compiler looks for the modules that a file depends on before the file is parsed. A line that
# starts with `query` and a name is taken for the declaration of a relation there, which depends on
# further modules that aren't supported in a package. In src, don't write such a line in a file that
# has no function with the name `query`.
apart=' maratus/data/open maratus/data/postgres maratus/data/sqlite maratus/testing/postgres maratus/testing/sqlite '
apart="$apart maratus/accounts/fetch maratus/accounts/atproto "
apart="$apart meta/ast meta/compiler meta/derive meta/derive/eq "

cinch=$CINCH_HOME/seed/target/release/cinch
work=$library.$$
trap 'rm -rf "$work"' EXIT
root=$work/root
new=$work/new
mkdir -p "$root" "$new/build"
sources | xargs cksum >"$new/started"
for entry in src/* upstream/cinch-sqlite/src/*; do
    ln -s "$(cd "$(dirname "$entry")" && pwd)/$(basename "$entry")" "$root/"
done
printf 'schema = 2\nname = "maratus/build"\nversion = "0.0.0"\nmodules = [{ path = "main.cinch" }]\n' >"$root/package.toml"

# program MODULE...: a program that imports these modules
program() {
    for module in "$@"; do echo "import $module as $(echo "$module" | tr / -)"; done
    printf '\nmain: Int\nmain = 0\n'
}
# wanted MODULE...: the ones for the library. The list from the compiler also contains modules without
# a source file, which are left out.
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
# The imported modules are listed in the manifest. Some of the standard library is already compiled.
sed -n 's/^module //p' "$("$cinch" base-artifact)/published" >"$work/there"
all=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).modules.map((one) => one.module).join("\n")' \
    "$root/build/main.manifest.json")
modules=$(wanted $(echo "$all" | grep -vxF -f "$work/there" -e main -e prelude))

program $modules | sed 's/^main: .*/marker: Unit -> Unit/; s/^main = .*/marker unit = unit/' >"$root/library.cinch"
# Without --no-inline, the library contains versions of functions for one type, such as `^@R$s2`. The
# numbers start at 1 in each compilation, so a program could have another function with that name, and
# results would be wrong.
compiler emit-object library.cinch -o "$new/library.o" --opt-level 0 --no-inline $(printf ' --package-module %s' $modules)
rm -f "$new/library.ll"
{
    printf 'name = "maratus/library"\nversion = "0.1.0"\n'
    for module in $modules; do printf '\n[[modules]]\nname = "%s"\npath = "%s.cinch"\n' "$module" "$module"; done
} >"$new/package.toml"

# If the library can't be used in a program, everything is compiled from the sources in each build.
mkdir -p "$root/vendor/maratus/library"
ln -s "$new" "$root/vendor/maratus/library/0.1.0"
compiler check main.cinch || { echo "The library can't be used, so the framework is compiled in each build" && exit 0; }
rm -rf "$library"
mv "$new" "$library"
# There's a library of 170 MB for each version of the compiler. Old ones are deleted after 14 days.
find "$(dirname "$library")" -mindepth 1 -maxdepth 1 -type d ! -path "$library" -mtime +14 -exec rm -rf {} +
