#!/bin/sh
# Install the compiler for Maratus in the folder CINCH_TOOLCHAINS, by default
# ~/.cache/cinch-toolchains, if it isn't there yet. The first time, this takes a few minutes.
# Rust and Clang are installed with mise. JOBS is the number of parallel jobs, by default one for
# each processor, up to 12.
#
# There are two folders for each revision:
#
#     548a73bd0269              the checkout of the compiler, which can also be used in other projects
#     548a73bd0269-1234567890   CINCH_HOME: links to the checkout, the patched compiler in `seed`, and
#                               in `wasm` the runtime and the tools for programs in a browser
#
# With the patches in `patches/seed`, programs can be linked with a compiled library of the framework
# (tools/library.sh), and compiled for a browser. If a patch can't be applied to a newer revision,
# `seed` is also a link, and none of them is used.
set -eu
cd "$(dirname "$0")/.."
root=${CINCH_TOOLCHAINS:?source env.sh first}
ours=${CINCH_HOME:?source env.sh first}
revision=$(cat tools/cinch-revision)
home=$root/$(printf %.12s "$revision")
patches=$PWD/upstream/patches/seed
processors=$(getconf _NPROCESSORS_ONLN)
jobs=${JOBS:-$((processors < 12 ? processors : 12))}

# link TARGET NAME: create a symbolic link. It could be in use in other builds, so it's only replaced
# if it's wrong.
link() {
    [ "$(readlink "$2" || true)" != "$1" ] || return 0
    mkdir -p "$(dirname "$2")"
    ln -sfn "$1" "$2"
}

# There's no command `clang` in this package. On macOS, the Clang of the system is used.
if [ "$(uname -s)" = Linux ]; then
    link "$(mise where conda:clang-21)/bin/clang-21" "$root/llvm/bin/clang"
    link clang "$root/llvm/bin/clang++"
fi

if [ ! -f "$home/seed/Cargo.toml" ]; then
    [ -d "$home/.git" ] || git init -q "$home"
    git -C "$home" fetch -q --depth=1 https://github.com/iand675/cinch.git "$revision"
    git -C "$home" checkout -q --detach FETCH_HEAD
fi

# build FOLDER PROGRAM: compile a program, and delete all other output
build() {
    [ ! -x "$1/target/release/$2" ] || return 0
    echo "Building $2, with details in $1/build.log"
    # Only one job is allowed in the Cargo configuration of the compiler.
    cargo build --release --locked -j "$jobs" --manifest-path "$1/Cargo.toml" --target-dir "$1/making" --bin "$2" \
        >"$1/build.log" 2>&1 || { tail -40 "$1/build.log" >&2 && return 1; }
    mkdir -p "$1/target/release"
    mv "$1/making/release/$2" "$1/target/release/"
    rm -r "$1/making"
}

# patched FOLDER: extract the source of the compiler, and apply our patches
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
        # The compiler and the runtime can already exist, from a cache.
        for made in target runtime/target; do
            [ ! -d "$ours/seed/$made" ] || mv "$ours/seed/$made" "$new/seed/$made"
        done
    else
        echo "Our patches can't be applied to this revision of Cinch, so the framework is compiled in each build. The details are in $ours/patches.log"
        rm -rf "$new/seed"
        ln -s "$home/seed" "$new/seed"
    fi
    rm -rf "$ours/seed"
    mv "$new/seed" "$ours/seed"
fi
# Building the compiler takes a few minutes.
build "$ours/seed" cinch
# This program is for manuals. It reads the types from the interface files of the compiler.
build "$home/tools/cinch-bootstrap" cinch-bootstrap

# For programs in a browser, such as the examples in manuals, these are the LLVM tools of Rust. The
# Clang of macOS can't compile WebAssembly.
tools=$(dirname "$(rustc --print target-libdir)")/bin
link "$tools/opt" "$ours/wasm/opt"
link "$tools/llc" "$ours/wasm/llc"
link "$tools/rust-lld" "$ours/wasm/wasm-ld"
if [ ! -f "$ours/wasm/libcinchruntime.a" ]; then
    echo "Building the runtime for browsers, with details in $ours/wasm/build.log"
    making=$(mktemp -d "$ours/wasm/making.XXXXXX")
    # The runtime is included in each program, so it's optimised for a small size.
    if CARGO_PROFILE_RELEASE_OPT_LEVEL=z CARGO_PROFILE_RELEASE_PANIC=abort CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
        cargo build --release --locked -j "$jobs" --manifest-path "$ours/seed/runtime/Cargo.toml" --target-dir "$making" \
        --target wasm32-unknown-unknown >"$ours/wasm/build.log" 2>&1; then
        mv "$making/wasm32-unknown-unknown/release/libcinchruntime.a" "$ours/wasm/"
    else
        echo "This revision of Cinch has no runtime for browsers, so readers of a manual can't change the values in its examples"
    fi
    rm -r "$making"
fi

# There's a new folder of 200 MB after each change to the revision or a patch.
find "$root" -mindepth 1 -maxdepth 1 -type d -name '????????????-*' ! -path "$ours" -mtime +14 -exec rm -rf {} +
