// Files for browsers that are part of a program: the script of live pages, the one that helps
// during development, and the usual look.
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

static const struct { const char *text; int64_t size; } parts[] = {
    {live, sizeof live}, {dev, sizeof dev}, {theme, sizeof theme},
};

int64_t cinchweb_client_size(int64_t which) { return parts[which].size; }
int64_t cinchweb_client_copy(int64_t which, char *to) {
    memcpy(to, parts[which].text, (size_t)parts[which].size);
    return 0;
}
