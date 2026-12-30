#!/bin/sh
# Install the packages that are used in Maratus in this folder, at the revisions in pins.env.
# `cinch-postgres` and `tree-sitter-cinch` are copied from the compiler's checkout, and patched.
set -eu
cd "$(dirname "$0")"
. ./pins.env
home=${CINCH_HOME:?source env.sh first}

if [ "$(git -C cinch-sqlite rev-parse HEAD 2>/dev/null || true)" != "$CINCH_SQLITE_REVISION" ]; then
    rm -rf cinch-sqlite
    git clone -q --no-checkout "$CINCH_SQLITE_URL" cinch-sqlite
    git -C cinch-sqlite checkout -q --detach "$CINCH_SQLITE_REVISION"
fi

# patched NAME FROM TO: copy a folder of the compiler's checkout, and apply our patches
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
patched tree-sitter-cinch tooling/tree-sitter-cinch tree-sitter-cinch
# The generated parser has a size of 43 MB. The output is only printed after an error.
if [ ! -e tree-sitter-cinch/src/parser.c ]; then
    (cd tree-sitter-cinch && tree-sitter generate >generate.log 2>&1) || { cat tree-sitter-cinch/generate.log && exit 1; }
fi
