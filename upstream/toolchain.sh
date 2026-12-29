#!/bin/sh
# Get the compiler that Maratus uses, unless it's here already: in the folder CINCH_TOOLCHAINS,
# ~/.cache/cinch-toolchains by default. The first time takes some minutes.
# Rust and Clang come from mise. JOBS is the number of jobs, one for each processor but 12 at
# most unless it's set.
set -eu
cd "$(dirname "$0")/.."
root=${CINCH_TOOLCHAINS:?source env.sh first}
home=${CINCH_HOME:?source env.sh first}
revision=$(cat tools/cinch-revision)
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

# build FOLDER PROGRAM
build() {
    [ ! -x "$home/$1/target/release/$2" ] || return 0
    echo "Building $2, with details in $home/build.log"
    # The compiler's own Cargo configuration allows one job.
    cargo build --release --locked -j "$jobs" --manifest-path "$home/$1/Cargo.toml" --bin "$2" \
        >"$home/build.log" 2>&1 || { tail -40 "$home/build.log" >&2 && return 1; }
}
# The compiler takes a few minutes.
build seed cinch
# This one reads the types out of what the compiler has checked, for manuals.
build tools/cinch-bootstrap cinch-bootstrap
