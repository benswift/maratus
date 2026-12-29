#!/bin/sh
# Check modules of the framework for mistakes, all of them if none is named:
#
#     tools/check.sh [maratus/theme]...
#
# `cinch check` alone doesn't find the syntax of html! and live! for a module in a folder.
set -eu
cd "$(dirname "$0")/.."
sh tools/made.sh
if [ $# = 0 ]; then
    # shellcheck disable=SC2046 # one word for each module
    set -- $(cd src && find . -name '*.cinch' | sed 's|^\./||; s|\.cinch$||' | sort)
    for module in "$@"; do
        grep -q "name = \"$module\", path = \"src/$module.cinch\"" package.toml || {
            echo "package.toml: $module isn't in the list of modules"
            exit 1
        }
    done
fi
root=${MARATUS_CACHE:-$PWD/build}/check-$$
trap 'rm -rf "$root"' EXIT
mkdir -p "$root"
for entry in src/* "$CINCH_HOME"/packages/web/src/* ../upstream/cinch-sqlite/src/* ../upstream/cinch-postgres/src/* ../upstream/cinch-postgres/snapshots; do
    ln -s "$(cd "$(dirname "$entry")" && pwd)/$(basename "$entry")" "$root/"
done
printf 'schema = 2\nname = "maratus/check"\nversion = "0.0.0"\nmodules = [{ path = "main.cinch" }]\n' >"$root/package.toml"
{
    for module in "$@"; do echo "import $module as $(echo "$module" | tr / -)"; done
    printf 'main: Int\nmain = 0\n'
} >"$root/main.cinch"
"$CINCH_HOME/seed/target/release/cinch" check "$root/main.cinch" --no-specialise-arguments 2>&1 | sed "s|$root/|src/|g" >"$root/log"
cat "$root/log"
! grep -q '^cinch: ' "$root/log"
