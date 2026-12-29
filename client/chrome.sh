#!/bin/sh
# Run a Chrome without a window that does what our input says, and answers in our output:
# messages of the DevTools protocol, each with a NUL at its end. No port is open. It has a
# profile of its own, which goes when it ends, and it ends with our input.
#
#     chrome.sh [OPTION]...
#
# Ends with 127 if there's no Chrome. It's part of programs that import maratus/chrome.
set -eu
export TMPDIR="${TMPDIR:-/tmp}"

newest() {
    found=
    for file in "$@"; do [ ! -x "$file" ] || found=$file; done
    [ -n "$found" ]
}
installed() {
    for name in google-chrome google-chrome-stable chromium chromium-browser; do
        found=$(command -v "$name") && return
    done
    return 1
}
if [ -n "${CHROME:-}" ]; then
    found=$CHROME
else
    newest "$HOME"/.agent-browser/browsers/chrome-*/chrome ||
        newest "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux*/chrome ||
        installed ||
        newest "/Applications/Chromium.app/Contents/MacOS/Chromium" "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ||
        exit 127
fi
command -v "$found" >/dev/null || exit 127

# Chrome also puts a socket there, and ends at once if its name has more than 107 characters.
[ ${#TMPDIR} -lt 60 ] || TMPDIR=/tmp
# Without a name, the one of macOS doesn't look at TMPDIR.
profile=$(mktemp -d "${TMPDIR%/}/chrome.XXXXXX")
trap 'rm -rf "$profile"' EXIT
# Ctrl-C also reaches Chrome, and its profile can only go after it.
trap : INT TERM
# On macOS, a key for this profile would otherwise go into the person's keychain.
"$found" --headless=new --remote-debugging-pipe --user-data-dir="$profile" --no-first-run \
    --no-default-browser-check --disable-background-networking --disable-component-update \
    --disable-sync --mute-audio --use-mock-keychain "$@" 3<&0 4>&1 </dev/null >/dev/null 2>&1
