// What a deck needs in a browser, as a part of programs that import cinchweb/decks/player.
#include <stdint.h>
#include <string.h>

static const char deck[] = {
#embed "../client/decks/deck.js"
};
static const char board[] = {
#embed "../client/decks/board.js"
};
static const char ink[] = {
#embed "../client/decks/ink.js"
};
static const char clock[] = {
#embed "../client/decks/clock.js"
};
static const char greeting[] = {
#embed "../client/decks/greeting.js"
};
static const char timer[] = {
#embed "../client/decks/timer.js"
};
static const char reveal[] = {
#embed "../client/decks/reveal/reveal.js"
};
static const char notes[] = {
#embed "../client/decks/reveal/notes.js"
};
static const char freehand[] = {
#embed "../client/decks/freehand/freehand.js"
};
static const char reveal_styles[] = {
#embed "../client/decks/reveal/reveal.css"
};
static const char styles[] = {
#embed "../client/decks/deck.css"
};
static const char look[] = {
#embed "../client/decks/look.css"
};
static const char reveal_license[] = {
#embed "../client/decks/reveal/LICENSE"
};
static const char freehand_license[] = {
#embed "../client/decks/freehand/LICENSE"
};
static const char sans[] = {
#embed "../client/decks/fonts/overpass/latin.woff2"
};
static const char sans_italic[] = {
#embed "../client/decks/fonts/overpass/latin-italic.woff2"
};
static const char sans_ext[] = {
#embed "../client/decks/fonts/overpass/latin-ext.woff2"
};
static const char sans_ext_italic[] = {
#embed "../client/decks/fonts/overpass/latin-ext-italic.woff2"
};
static const char mono[] = {
#embed "../client/decks/fonts/overpass-mono/latin.woff2"
};
static const char mono_ext[] = {
#embed "../client/decks/fonts/overpass-mono/latin-ext.woff2"
};
static const char sans_license[] = {
#embed "../client/decks/fonts/overpass/LICENSE"
};
static const char mono_license[] = {
#embed "../client/decks/fonts/overpass-mono/LICENSE"
};

// The order is that of the names in player.cinch.
static const struct { const char *text; int64_t size; } parts[] = {
    {deck, sizeof deck}, {board, sizeof board}, {ink, sizeof ink}, {clock, sizeof clock},
    {greeting, sizeof greeting}, {timer, sizeof timer}, {reveal, sizeof reveal},
    {notes, sizeof notes}, {freehand, sizeof freehand}, {reveal_styles, sizeof reveal_styles},
    {styles, sizeof styles}, {look, sizeof look}, {reveal_license, sizeof reveal_license},
    {freehand_license, sizeof freehand_license}, {sans, sizeof sans},
    {sans_italic, sizeof sans_italic}, {sans_ext, sizeof sans_ext},
    {sans_ext_italic, sizeof sans_ext_italic}, {mono, sizeof mono}, {mono_ext, sizeof mono_ext},
    {sans_license, sizeof sans_license}, {mono_license, sizeof mono_license},
};

int64_t cinchweb_decks_size(int64_t which) { return parts[which].size; }
int64_t cinchweb_decks_copy(int64_t which, char *to) {
    memcpy(to, parts[which].text, (size_t)parts[which].size);
    return 0;
}

// A hash of all of them (FNV-1a), which is part of their address.
int64_t cinchweb_decks_stamp(int64_t unused) {
    (void)unused;
    uint64_t stamp = 14695981039346656037u;
    for (size_t which = 0; which < sizeof parts / sizeof *parts; which++)
        for (int64_t at = 0; at < parts[which].size; at++)
            stamp = (stamp ^ (unsigned char)parts[which].text[at]) * 1099511628211u;
    return (int64_t)(stamp >> 1);
}
