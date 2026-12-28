#!/bin/sh
# Write the files that programs have inside, such as those for browsers, into Cinch modules:
# src/cinchweb/made/client.cinch and src/cinchweb/made/decks.cinch. Every build calls this, and so
# does check.sh. If no file has changed, there's nothing to do.
set -eu
cd "$(dirname "$0")/.."
upstream=../upstream/cinch-web/client

# `reveal/deck.js` for client/decks/reveal/deck.js in the module of client/decks
short() {
    name=${1#"$folder/"}
    echo "${name#"$upstream/"}"
}

# `reveal-deck-js`
constant() { short "$1" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g'; }

# What a file says, as a literal. Its last line may have no end. Fonts aren't text, and a literal
# only holds UTF-8, so they're in base64.
literal() {
    case $1 in *.woff2)
        printf '"%s"\n' "$(base64 <"$1" | tr -d '\n')"
        return ;;
    esac
    end='\\n'
    [ -z "$(tail -c 1 "$1")" ] || end=
    LC_ALL=C awk -v end="$end" '
        BEGIN { ORS = ""; print "\"" }
        NR > 1 { print "\\n" }
        { gsub(/\\/, "&&"); gsub(/"/, "\\\\&"); gsub(/\r/, "\\r"); print }
        END { print (NR ? end : "") "\"\n" }' "$1"
}

# module NAME FOLDER FILE...
module() {
    made=src/cinchweb/made/$1.cinch folder=$2
    shift 2
    stamp=$(cksum tools/made.sh "$@" | cksum | cut -d ' ' -f 1)
    [ "$(head -n 1 "$made" 2>/dev/null)" != "-- $stamp" ] || return 0
    mkdir -p build src/cinchweb/made
    {
        printf -- '-- %s\n-- The files of %s. tools/made.sh writes this, so change them there.\n\n' "$stamp" "$folder"
        printf 'export stamp, files'
        for file; do printf ', %s' "$(constant "$file")"; done
        printf '\n\n-- | Another one when any of the files has changed\nstamp: String\nstamp = "%s"\n' "$stamp"
        for file; do
            name=$(constant "$file")
            text=$(literal "$file")
            printf '\n%s: String\n%s = %s\n' "$name" "$name" "$text"
        done
        printf '\n-- | The name of each file, what it says, and whether that is in base64\nfiles: List (String, String, Bool)\nfiles =\n'
        next='['
        for file; do
            case $file in *.woff2) coded=True ;; *) coded=False ;; esac
            printf '  %s ("%s", %s, %s)\n' "$next" "$(short "$file")" "$(constant "$file")" "$coded"
            next=,
        done
        echo '  ]'
    } >"build/made.$$"
    mv "build/made.$$" "$made"
}

# shellcheck disable=SC2046 # one word for each file, and none has a space
{
    module client client "$upstream/cinch-live.js" $(find client -path client/decks -prune -o -type f -print | LC_ALL=C sort)
    module decks client/decks $(find client/decks -type f ! -name '*.md' ! -name '*.d.ts' | LC_ALL=C sort)
}
