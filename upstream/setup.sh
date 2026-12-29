#!/bin/sh
# Fill this folder with the packages that the framework and the pilots use, at the revisions
# in pins.env. `cinch-web`, `cinch-postgres` and `tree-sitter-cinch` are the compiler's, with the
# patches from here.
#
#     upstream/setup.sh           what a build needs
#     upstream/setup.sh site      and the baseline of benswift.me, with its built output
set -eu
cd "$(dirname "$0")"
. ./pins.env
home=${CINCH_HOME:?source env.sh first}
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')

# clone NAME URL REVISION [LOCAL]: from a checkout on this machine if it has the revision
clone() {
    [ "$(git -C "$1" rev-parse HEAD 2>/dev/null || true)" != "$3" ] || return 0
    rm -rf "$1"
    from=$2
    if [ -d "${4:-/nowhere}" ] && git -C "$4" cat-file -e "$3^{commit}" 2>/dev/null; then from=$4; fi
    git clone -q --no-checkout "$from" "$1"
    git -C "$1" checkout -q --detach "$3"
}

clone cinch-sqlite "$CINCH_SQLITE_URL" "$CINCH_SQLITE_REVISION" "$HOME/projects/cinch-sqlite"

# patched NAME FROM TO: a folder of the compiler's checkout, with our patches
patched() {
    stamp=$(cat "patches/$1"/*.patch | cksum)-$(basename "$home")
    [ "$(cat "$3/.stamp" 2>/dev/null || true)" != "$stamp" ] || return 0
    rm -rf "$3"
    cp -R "$home/$2" "$3"
    chmod -R u+w "$3"
    for patch in "patches/$1"/*.patch; do
        patch -s -p1 -d "$3" <"$patch"
    done
    echo "$stamp" >"$3/.stamp"
}

patched postgres packages/postgres cinch-postgres
patched web packages/web cinch-web
patched tree-sitter-cinch tooling/tree-sitter-cinch tree-sitter-cinch
# The parser for the grammar has 43 MB. What this says only matters if it fails.
if [ ! -e tree-sitter-cinch/src/parser.c ]; then
    (cd tree-sitter-cinch && tree-sitter generate >generate.log 2>&1) || { cat tree-sitter-cinch/generate.log && exit 1; }
fi

if [ "${1:-}" = site ]; then
    # The built baseline is 1 GB with its packages, so worktrees share the main one's if it's at
    # the same revision.
    shared=$main/upstream/benswift.me-baseline
    if [ "$main" != "$(cd .. && pwd)" ] && [ -d "$shared/dist" ] && [ "$(git -C "$shared" rev-parse HEAD)" = "$SITE_REVISION" ]; then
        [ "$(readlink benswift.me-baseline)" != "$shared" ] || exit 0
        rm -rf benswift.me-baseline
        ln -s "$shared" benswift.me-baseline
        exit
    fi
    clone benswift.me-baseline "$SITE_URL" "$SITE_REVISION" "$HOME/projects/benswift-me"
    if [ ! -d benswift.me-baseline/dist ]; then
        cd benswift.me-baseline
        export MISE_TRUSTED_CONFIG_PATHS="$PWD"
        mise install
        # Without the environment, so that no credential of this shell reaches the build
        mise exec -- sh -c 'env -i HOME="$HOME" PATH="$PATH" CI=1 ASTRO_TELEMETRY_DISABLED=1 sh -c "pnpm install --frozen-lockfile && pnpm run build"'
    fi
fi
