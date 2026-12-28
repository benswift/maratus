// The browser's side of live pages, and of pages in development, as part of the program.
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

int64_t cinchweb_client_size(int64_t which) { return which ? sizeof dev : sizeof live; }
int64_t cinchweb_client_copy(int64_t which, char *to) {
    memcpy(to, which ? dev : live, which ? sizeof dev : sizeof live);
    return 0;
}
