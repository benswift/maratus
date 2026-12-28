// The sockets of a server that runs on one thread. Cinch gets the next event, and
// handles it before it gets another. Input is passed on as it arrives. Output waits
// here until the peer takes it, up to a limit, so a slow peer doesn't delay the others.
// Another limit is for the output of all peers together, and for the input that the program
// keeps because a request or a message isn't whole yet.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

// SPARE is how many files the program can still open for itself, such as those of a
// database, when there are as many connections as possible.
enum { MAX_CONNECTIONS = 4096, SPARE = 64, CHUNK = 65536, SMALL = 16384, LINGER = 2000, PAUSE = 200 };
enum event { FAILED = -1, TICK, OPENED, RECEIVED, CLOSED, STOPPED };

struct connection {
    int fd;            // -1 if the place is free
    int32_t turn;      // counts the uses of this place, so that old numbers don't match
    enum { OPEN, CLOSING, LINGERING } state;
    int64_t until;     // when to stop lingering, in milliseconds
    int gone;          // report that it closed
    char *out;
    size_t start, end, room;
    int64_t kept;      // bytes of input that the program keeps
};

static struct connection table[MAX_CONNECTIONS];
static struct pollfd polled[MAX_CONNECTIONS + 2];
static int places[MAX_CONNECTIONS + 2];
static int listener = -1, wake[2] = {-1, -1}, most = MAX_CONNECTIONS, used, ready, cursor;
static int64_t limit, limit_for_all, waiting_for_all, kept_for_all, event_id, event_size, accept_after;
static char chunk[CHUNK];
static volatile sig_atomic_t stopped;

// The signal can arrive on another thread than the one that waits in poll, so it doesn't
// interrupt that. A byte in a pipe does.
static void stop(int number) {
    int error = errno;
    (void)number;
    stopped = 1;
    if (write(wake[1], "", 1) < 0) {} // the pipe is full, so poll ends anyway
    errno = error;
}

static int64_t clock_millis(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static int64_t name_of(int place) { return ((int64_t)table[place].turn << 16) | place; }

static struct connection *find(int64_t id) {
    int place = (int)(id & 0xffff);
    if (id < 0 || place >= used) return NULL;
    struct connection *c = &table[place];
    return c->fd >= 0 && c->turn == (int32_t)(id >> 16) ? c : NULL;
}

static void drop_output(struct connection *c) {
    waiting_for_all -= (int64_t)c->room;
    free(c->out);
    c->out = NULL;
    c->start = c->end = c->room = 0;
}

// Small requests are always taken, also when others have used up the room for big ones.
static int64_t counted(int64_t size) { return size > SMALL ? size : 0; }

static void keep(struct connection *c, int64_t size) {
    kept_for_all += counted(size) - counted(c->kept);
    c->kept = size;
}

static void release(struct connection *c) {
    close(c->fd);
    drop_output(c);
    keep(c, 0);
    c->fd = -1;
}

static int prepare(int fd) {
    int one = 1;
#ifdef SO_NOSIGPIPE
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
    fcntl(fd, F_SETFD, FD_CLOEXEC);
    return fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
}

// Many systems let a program open 1,024 files unless it asks for more. Ask, and take fewer
// connections if that isn't allowed.
static void make_room(void) {
    struct rlimit files;
    if (getrlimit(RLIMIT_NOFILE, &files)) return;
    if (files.rlim_cur < MAX_CONNECTIONS + SPARE) {
        rlim_t before = files.rlim_cur;
        files.rlim_cur = files.rlim_max < MAX_CONNECTIONS + SPARE ? files.rlim_max : MAX_CONNECTIONS + SPARE;
        if (setrlimit(RLIMIT_NOFILE, &files)) files.rlim_cur = before;
    }
    if (files.rlim_cur < MAX_CONNECTIONS + SPARE)
        most = files.rlim_cur > 2 * SPARE ? (int)files.rlim_cur - SPARE : SPARE;
}

// Listen on a port of the loopback interface, or of every one. The limits are bytes that
// wait for one connection, and for all, in each direction. Gives the port, which the system
// chooses if it's zero, or a negative errno.
int64_t cinchweb_loop_listen(int64_t port, int64_t everywhere, int64_t for_one, int64_t for_all) {
    struct sockaddr_in address = {0};
    socklen_t size = sizeof address;
    int one = 1;
    if (listener >= 0) return -EALREADY;
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -errno;
    address.sin_family = AF_INET;
    address.sin_port = htons((uint16_t)port);
    address.sin_addr.s_addr = htonl(everywhere ? INADDR_ANY : INADDR_LOOPBACK);
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    if (bind(fd, (struct sockaddr *)&address, sizeof address) || listen(fd, 512) || prepare(fd) ||
        getsockname(fd, (struct sockaddr *)&address, &size) ||
        (wake[0] < 0 && (pipe(wake) || prepare(wake[0]) || prepare(wake[1])))) {
        int error = errno;
        close(fd);
        return -error;
    }
    struct sigaction action = {0};
    action.sa_handler = stop;
    sigaction(SIGTERM, &action, NULL);
    sigaction(SIGINT, &action, NULL);
    // These would end the program when a browser hangs up, or when a file can't get longer. The
    // write fails instead.
    signal(SIGPIPE, SIG_IGN);
    signal(SIGXFSZ, SIG_IGN);
    make_room();
    listener = fd;
    limit = for_one;
    limit_for_all = for_all;
    return ntohs(address.sin_port);
}

// A port of the loopback interface that nobody uses at the moment, or -1.
int64_t cinchweb_loop_free_port(void) {
    struct sockaddr_in address = {.sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
    socklen_t size = sizeof address;
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    int failed = bind(fd, (struct sockaddr *)&address, sizeof address) || getsockname(fd, (struct sockaddr *)&address, &size);
    close(fd);
    return failed ? -1 : ntohs(address.sin_port);
}

static int take_place(int fd) {
    for (int i = 0; i < most; i++) {
        struct connection *c = &table[i];
        if (i < used && c->fd >= 0) continue;
        if (i >= used) used = i + 1;
        c->fd = fd;
        c->turn = (c->turn + 1) & 0x7fffffff;
        c->state = OPEN;
        c->gone = 0;
        return i;
    }
    return -1;
}

// Send what the socket takes now. Gives -1 if the peer has gone.
static int flush(struct connection *c) {
    while (c->start < c->end) {
        ssize_t n = send(c->fd, c->out + c->start, c->end - c->start, MSG_NOSIGNAL);
        if (n > 0) c->start += (size_t)n;
        else if (n < 0 && errno == EINTR) continue;
        else if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return 0;
        else return -1;
    }
    if (c->room > CHUNK) drop_output(c);
    c->start = c->end = 0;
    return 0;
}

// Closing a socket that has unread input resets the connection, and the peer can lose what
// it was just sent. So say that there's no more, and then read until the peer closes too.
static void linger(struct connection *c) {
    shutdown(c->fd, SHUT_WR);
    c->state = LINGERING;
    c->until = clock_millis() + LINGER;
}

// Wait up to this long for the next event. Its kind is the result, and the functions
// below give the rest.
int64_t cinchweb_loop_next(int64_t millis) {
    event_size = 0;
    for (;;) {
        if (stopped) return STOPPED;
        while (cursor < ready) {
            struct pollfd p = polled[cursor];
            int place = places[cursor++];
            if (place < 0) {
                if (p.fd != listener || !(p.revents & POLLIN)) continue;
                int fd = accept(listener, NULL, NULL);
                if (fd < 0) {
                    // Without this, a program that has run out of files would spin.
                    if (errno != EAGAIN && errno != EWOULDBLOCK) accept_after = clock_millis() + PAUSE;
                    continue;
                }
                cursor--; // there may be another
                if (prepare(fd) || (place = take_place(fd)) < 0) {
                    close(fd);
                    continue;
                }
                event_id = name_of(place);
                return OPENED;
            }
            struct connection *c = &table[place];
            if (c->fd != p.fd) continue;
            event_id = name_of(place);
            if (c->gone || (p.revents & POLLOUT && flush(c))) {
                release(c);
                return CLOSED;
            }
            if (c->state == CLOSING && c->start == c->end) linger(c);
            if (p.revents & (POLLIN | POLLHUP | POLLERR)) {
                ssize_t n = recv(c->fd, chunk, CHUNK, 0);
                if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) continue;
                if (n <= 0) {
                    release(c);
                    return CLOSED;
                }
                if (c->state != OPEN) continue; // nobody wants what it says now
                event_size = n;
                return RECEIVED;
            }
        }
        int n = 0, wait = (int)millis, urgent = 0;
        int64_t now = clock_millis();
        polled[n] = (struct pollfd){now < accept_after ? -1 : listener, POLLIN, 0};
        if (now < accept_after && wait > PAUSE) wait = PAUSE;
        places[n++] = -1;
        polled[n] = (struct pollfd){wake[0], POLLIN, 0};
        places[n++] = -1;
        for (int i = 0; i < used; i++) {
            struct connection *c = &table[i];
            if (c->fd < 0) continue;
            int waiting = c->start < c->end;
            if (c->state == LINGERING && now >= c->until) c->gone = 1;
            if (c->gone || (c->state == CLOSING && !waiting)) urgent = 1;
            polled[n] = (struct pollfd){c->fd, (short)(POLLIN | (waiting ? POLLOUT : 0)), 0};
            places[n++] = i;
        }
        int found = poll(polled, (nfds_t)n, urgent ? 0 : wait);
        if (found < 0 && errno != EINTR) return FAILED;
        cursor = 0;
        ready = found < 0 ? 0 : n;
        if (found == 0 && !urgent && wait == (int)millis) {
            ready = 0;
            return TICK;
        }
    }
}

int64_t cinchweb_loop_event_id(void) { return event_id; }
int64_t cinchweb_loop_event_size(void) { return event_size; }
int64_t cinchweb_loop_event_take(char *to) {
    memcpy(to, chunk, (size_t)event_size);
    return event_size;
}

// Send bytes after those that are still waiting. Gives how many wait now, or -1 if the
// connection is gone or too far behind, in which case the next event closes it.
int64_t cinchweb_loop_send(int64_t id, const char *data, int64_t size) {
    struct connection *c = find(id);
    if (!c || c->gone || c->state != OPEN || size < 0) return -1;
    size_t waiting = c->end - c->start;
    if (waiting == 0) {
        while (size > 0) {
            ssize_t n = send(c->fd, data, (size_t)size, MSG_NOSIGNAL);
            if (n < 0 && errno == EINTR) continue;
            if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) break;
            if (n <= 0) {
                c->gone = 1;
                return -1;
            }
            data += n;
            size -= n;
        }
        if (size == 0) return 0;
    }
    if ((int64_t)waiting + size > limit) {
        c->gone = 1;
        return -1;
    }
    if (c->start) {
        memmove(c->out, c->out + c->start, waiting);
        c->start = 0;
        c->end = waiting;
    }
    if (c->room < waiting + (size_t)size) {
        size_t room = (waiting + (size_t)size) * 2;
        int64_t more = (int64_t)(room - c->room);
        char *out = waiting_for_all + more > limit_for_all ? NULL : realloc(c->out, room);
        if (!out) {
            c->gone = 1;
            return -1;
        }
        waiting_for_all += more;
        c->out = out;
        c->room = room;
    }
    memcpy(c->out + c->end, data, (size_t)size);
    c->end += (size_t)size;
    return (int64_t)(c->end - c->start);
}

// Say how many bytes of a connection's input the program keeps now. Gives -1 if that's too
// much for all connections together.
int64_t cinchweb_loop_keep(int64_t id, int64_t size) {
    struct connection *c = find(id);
    if (!c) return -1;
    if (size > c->kept && kept_for_all + counted(size) - counted(c->kept) > limit_for_all) return -1;
    keep(c, size);
    return 0;
}

// Close a connection once its output is sent. The event CLOSED follows.
int64_t cinchweb_loop_close(int64_t id) {
    struct connection *c = find(id);
    if (!c) return -1;
    if (c->state == OPEN) c->state = CLOSING;
    keep(c, 0);
    return 0;
}

int64_t cinchweb_loop_finish(void) {
    for (int i = 0; i < used; i++)
        if (table[i].fd >= 0) {
            flush(&table[i]);
            release(&table[i]);
        }
    if (listener >= 0) close(listener);
    listener = -1;
    return 0;
}
