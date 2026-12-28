// The browser's side of live pages, as part of the program.
#include <stdint.h>
#include <string.h>

static const char client[] = {
#embed "cinch-live.js"
    , '\n',
#embed "../client/live.js"
};

int64_t cinchweb_client_size(void) { return sizeof client; }
int64_t cinchweb_client_copy(char *to) {
    memcpy(to, client, sizeof client);
    return sizeof client;
}
