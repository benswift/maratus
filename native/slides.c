// What `cinchweb slides` runs in a page, as a part of that program.
#include <stdint.h>
#include <string.h>

static const char fit[] = {
#embed "../client/slides/fit.js"
};
static const char paper[] = {
#embed "../client/slides/paper.js"
};

// The numbers are those in command/slides.cinch.
static const struct { const char *text; int64_t size; } parts[] = {{fit, sizeof fit}, {paper, sizeof paper}};

int64_t cinchweb_slides_size(int64_t which) { return parts[which].size; }
int64_t cinchweb_slides_copy(int64_t which, int64_t to) {
    memcpy((char *)to, parts[which].text, (size_t)parts[which].size);
    return 0;
}
