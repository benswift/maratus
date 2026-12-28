#!/bin/sh
# Get the compiler that this workspace is pinned to, unless it's here already: in the folder
# CINCH_TOOLCHAINS, ~/.cache/cinch-toolchains by default. The first time takes some minutes
# and needs Rust, and Clang 21 from the system. JOBS is the number of jobs, 12 unless it's set.
set -eu
cd "$(dirname "$0")/.."
root=${CINCH_TOOLCHAINS:?source env.sh first}
home=${CINCH_HOME:?source env.sh first}
revision=$(cat tools/cinch-revision)

if [ ! -x "$root/llvm/bin/clang" ]; then
    mkdir -p "$root"
    for folder in /usr/lib/llvm-21 /opt/homebrew/opt/llvm@21 /usr/local/opt/llvm@21; do
        [ ! -x "$folder/bin/clang" ] || ln -sfn "$folder" "$root/llvm"
    done
fi
if [ ! -x "$root/llvm/bin/clang" ]; then
    echo "Install Clang 21 first, with \`apt install clang-21 llvm-21\` or \`brew install llvm@21\`." >&2
    echo "If LLVM 21 is somewhere else, make $root/llvm a link to it." >&2
    exit 1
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
    cargo build --release --locked -j "${JOBS:-12}" --manifest-path "$home/$1/Cargo.toml" --bin "$2" \
        >"$home/build.log" 2>&1 || { tail -40 "$home/build.log" >&2 && return 1; }
}
# The compiler takes a few minutes.
build seed cinch
# This one reads the types out of what the compiler has checked, for manuals.
build tools/cinch-bootstrap cinch-bootstrap
