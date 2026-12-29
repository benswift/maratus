# Puts the command `maratus` on the path, and the compiler, Clang, Node and pnpm that it uses.
# Source it in a checkout, from sh or zsh.
MARATUS_HOME=$(git rev-parse --show-toplevel)
CINCH_TOOLCHAINS=${CINCH_TOOLCHAINS:-$HOME/.cache/cinch-toolchains}
# Our compiler is another one after a change to our patches.
CINCH_HOME="$CINCH_TOOLCHAINS/$(cut -c1-12 "$MARATUS_HOME/tools/cinch-revision")-$(cat "$MARATUS_HOME"/upstream/patches/seed/*.patch | cksum | cut -d ' ' -f 1)"
MARATUS_CACHE="$MARATUS_HOME/.local/build"
export MARATUS_HOME CINCH_TOOLCHAINS CINCH_HOME MARATUS_CACHE
export PATH="$MARATUS_HOME/.local/bin:$MARATUS_HOME/bin:$CINCH_HOME/seed/target/release:$CINCH_TOOLCHAINS/llvm/bin:$PATH"
