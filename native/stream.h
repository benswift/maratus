// A tree on its way to Cinch, as one block of bytes that grows. Numbers are 32 bits,
// little-endian, and a text has its length in front of it.
#ifndef CINCHWEB_STREAM_H
#define CINCHWEB_STREAM_H
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

struct stream {
    unsigned char *data;
    size_t size, room;
    int failed; // out of memory, so nothing more is written
};

static inline void put_bytes(struct stream *s, const void *from, size_t size) {
    if (s->failed) return;
    if (s->size + size > s->room) {
        size_t room = (s->size + size) * 2 + 256;
        unsigned char *data = realloc(s->data, room);
        if (!data) {
            s->failed = 1;
            return;
        }
        s->data = data;
        s->room = room;
    }
    if (size) memcpy(s->data + s->size, from, size);
    s->size += size;
}

static inline void put_byte(struct stream *s, int value) {
    unsigned char byte = (unsigned char)value;
    put_bytes(s, &byte, 1);
}

static inline void put_number(struct stream *s, long value) {
    uint32_t number = value < 0 ? 0 : (uint32_t)value;
    unsigned char bytes[4] = {number & 255, number >> 8 & 255, number >> 16 & 255, number >> 24};
    put_bytes(s, bytes, 4);
}

static inline void put_text(struct stream *s, const void *from, size_t size) {
    put_number(s, (long)size);
    put_bytes(s, from, size);
}

static inline void put_string(struct stream *s, const char *text) {
    put_text(s, text ? text : "", text ? strlen(text) : 0);
}

// Hand the bytes over and let go of them.
static inline int64_t take_stream(struct stream *s, char *to) {
    size_t size = s->size;
    if (size) memcpy(to, s->data, size);
    free(s->data);
    *s = (struct stream){0};
    return (int64_t)size;
}
#endif
