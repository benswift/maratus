#!/bin/sh
# Get the compiler that Maratus uses, unless it's here already: in the folder CINCH_TOOLCHAINS,
# ~/.cache/cinch-toolchains by default. The first time takes some minutes.
# Rust and Clang come from mise. JOBS is the number of jobs, one for each processor but 12 at
# most unless it's set.
#
# Two folders for each revision:
#
#     548a73bd0269              the compiler's checkout, which other projects can use as well
#     548a73bd0269-1234567890   CINCH_HOME: links to all of it, but the compiler `seed` is ours
#
# With the patches in `patches/seed`, a program can link a framework that's compiled already
# (tools/library.sh). If one of them doesn't fit a newer compiler, that's a link as well, and
# every build compiles the framework too.
set -eu
cd "$(dirname "$0")/.."
root=${CINCH_TOOLCHAINS:?source env.sh first}
ours=${CINCH_HOME:?source env.sh first}
revision=$(cat tools/cinch-revision)
home=$root/$(printf %.12s "$revision")
patches=$PWD/upstream/patches/seed
processors=$(getconf _NPROCESSORS_ONLN)
jobs=${JOBS:-$((processors < 12 ? processors : 12))}

# The package has no plain `clang`. macOS has one of its own.
if [ "$(uname -s)" = Linux ]; then
    clang=$(mise where conda:clang-21)/bin/clang-21
    # Other builds may be using the link, so leave it alone if it's right.
    if [ "$(readlink "$root/llvm/bin/clang" || true)" != "$clang" ]; then
        mkdir -p "$root/llvm/bin"
        ln -sfn "$clang" "$root/llvm/bin/clang"
        ln -sfn clang "$root/llvm/bin/clang++"
    fi
fi

if [ ! -f "$home/seed/Cargo.toml" ]; then
    [ -d "$home/.git" ] || git init -q "$home"
    git -C "$home" fetch -q --depth=1 https://github.com/iand675/cinch.git "$revision"
    git -C "$home" checkout -q --detach FETCH_HEAD
fi

# build FOLDER PROGRAM: compile a program, and keep nothing else of it
build() {
    [ ! -x "$1/target/release/$2" ] || return 0
    echo "Building $2, with details in $1/build.log"
    # The compiler's own Cargo configuration allows one job.
    cargo build --release --locked -j "$jobs" --manifest-path "$1/Cargo.toml" --target-dir "$1/making" --bin "$2" \
        >"$1/build.log" 2>&1 || { tail -40 "$1/build.log" >&2 && return 1; }
    mkdir -p "$1/target/release"
    mv "$1/making/release/$2" "$1/target/release/"
    rm -r "$1/making"
}

# patched FOLDER: the compiler's source with our patches
patched() {
    git -C "$home" archive HEAD seed | tar -xf - -C "$1"
    for patch in "$patches"/*.patch; do
        patch -s -p1 -d "$1" <"$patch" >"$ours/patches.log" 2>&1 || return 1
    done
}

if [ ! -f "$ours/seed/Cargo.toml" ]; then
    mkdir -p "$ours"
    for entry in "$home"/*; do
        [ "$entry" = "$home/seed" ] || ln -sfn "$entry" "$ours/"
    done
    new=$(mktemp -d "$ours/new.XXXXXX")
    trap 'rm -rf "$new"' EXIT
    if patched "$new"; then
        # The program and what it links can be there already, from a cache.
        for made in target runtime/target; do
            [ ! -d "$ours/seed/$made" ] || mv "$ours/seed/$made" "$new/seed/$made"
        done
    else
        echo "Our patches don't fit this revision of Cinch, so each build compiles the framework too. $ours/patches.log says where"
        rm -rf "$new/seed"
        ln -s "$home/seed" "$new/seed"
    fi
    rm -rf "$ours/seed"
    mv "$new/seed" "$ours/seed"
fi
# The compiler takes a few minutes.
build "$ours/seed" cinch
# This one reads the types out of what the compiler has checked, for manuals.
build "$home/tools/cinch-bootstrap" cinch-bootstrap

# Each change to the revision or a patch makes a new folder of ours, with 200 MB.
find "$root" -mindepth 1 -maxdepth 1 -type d -name '????????????-*' ! -path "$ours" -mtime +14 -exec rm -rf {} +
