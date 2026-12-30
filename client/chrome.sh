#!/bin/sh
# Run Chrome without a window. Messages of the DevTools protocol are passed from standard input to
# Chrome, and from Chrome to standard output, each with a null character at the end. No port is
# opened. The profile is temporary, and Chrome is stopped at the end of the input.
#
#     chrome.sh [OPTION]...
#
# The exit status is 127 if Chrome wasn't found. This script is included in programs that import
# maratus/chrome.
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

# Chrome also creates a socket there, and exits immediately if the path has more than 107
# characters.
[ ${#TMPDIR} -lt 60 ] || TMPDIR=/tmp
# Without a template, TMPDIR is ignored by the mktemp of macOS.
profile=$(mktemp -d "${TMPDIR%/}/chrome.XXXXXX")
trap 'rm -rf "$profile"' EXIT
# Ctrl-C is also sent to Chrome, and the profile can only be deleted after Chrome has ended.
trap : INT TERM
# On macOS, a key for this profile would otherwise be stored in the person's keychain.
"$found" --headless=new --remote-debugging-pipe --user-data-dir="$profile" --no-first-run \
    --no-default-browser-check --disable-background-networking --disable-component-update \
    --disable-sync --mute-audio --use-mock-keychain "$@" 3<&0 4>&1 </dev/null >/dev/null 2>&1
