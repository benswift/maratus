// Files for browsers that are part of a program: the script of live pages, the one that helps
// during development, the usual look, and the look and the script of the pages of resources.
#include <stdint.h>
#include <string.h>

static const char live[] = {
#embed "cinch-live.js"
    , '\n',
#embed "../client/live.js"
};

static const char dev[] = {
#embed "../client/dev.js"
};

static const char theme[] = {
#embed "../client/theme.css"
};

static const char resources[] = {
#embed "../client/resources.js"
};

static const char resources_look[] = {
#embed "../client/resources.css"
};

static const struct { const char *text; int64_t size; } parts[] = {
    {live, sizeof live}, {dev, sizeof dev}, {theme, sizeof theme},
    {resources, sizeof resources}, {resources_look, sizeof resources_look},
};

int64_t cinchweb_client_size(int64_t which) { return parts[which].size; }
int64_t cinchweb_client_copy(int64_t which, char *to) {
    memcpy(to, parts[which].text, (size_t)parts[which].size);
    return 0;
}

// A hash of the file (FNV-1a).
int64_t cinchweb_client_stamp(int64_t which) {
    uint64_t stamp = 14695981039346656037u;
    for (int64_t at = 0; at < parts[which].size; at++)
        stamp = (stamp ^ (unsigned char)parts[which].text[at]) * 1099511628211u;
    return (int64_t)(stamp >> 1);
}
