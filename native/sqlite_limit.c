// A time limit for SQLite's statements, which it doesn't have by itself. SQLite calls `late`
// after every so many steps of a statement, and stops with SQLITE_INTERRUPT if it isn't zero.
// The linker leaves this out of a program that doesn't call it, so only one that uses SQLite
// needs the library.
#include <stdint.h>
#include <time.h>

struct sqlite3;
void sqlite3_progress_handler(struct sqlite3 *, int, int (*)(void *), void *);

enum { STEPS = 1000 };

static _Thread_local int64_t until; // in milliseconds, or zero for no limit

static int64_t clock_millis(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static int late(void *nothing) { return until != 0 && clock_millis() > until; }

// Watch the statements of a connection.
int64_t cinchweb_sqlite_watch(int64_t connection) {
    sqlite3_progress_handler((struct sqlite3 *)connection, STEPS, late, NULL);
    return 0;
}

// Give this thread's statements so many milliseconds from now, or any time with zero.
int64_t cinchweb_sqlite_allow(int64_t millis) {
    until = millis > 0 ? clock_millis() + millis : 0;
    return 0;
}
