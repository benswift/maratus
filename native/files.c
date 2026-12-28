// What Cinch's library doesn't have for files and processes: a folder's whole tree at once
// with times, copies that keep them, a pause, and whether a program that was started is still
// running.
#define _GNU_SOURCE
#include "stream.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <stdio.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
#ifdef __linux__
#include <sys/prctl.h>
#endif

enum { DEEPEST = 64 };

static struct stream found;

#ifdef __APPLE__
#define MODIFIED(s) ((s).st_mtimespec)
#else
#define MODIFIED(s) ((s).st_mtim)
#endif

static void put_wide(uint64_t number) {
    put_number(&found, (long)(number & 0xffffffff));
    put_number(&found, (long)(number >> 32));
}

static int by_name(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }

// Add the files below a folder, sorted by name. `path` is the folder, and what comes after
// `skip` bytes of it is the name that goes out. Hidden files and links that lead nowhere are
// left out.
static int scan(char *path, size_t length, size_t skip, int depth) {
    DIR *folder = opendir(path);
    if (!folder) return -1;
    char **names = NULL;
    size_t count = 0, room = 0;
    for (struct dirent *entry; (entry = readdir(folder));) {
        if (entry->d_name[0] == '.' && strcmp(entry->d_name, ".well-known") && strcmp(entry->d_name, ".nojekyll")) continue;
        if (count == room) names = realloc(names, (room = room * 2 + 16) * sizeof *names);
        names[count++] = strdup(entry->d_name);
    }
    closedir(folder);
    qsort(names, count, sizeof *names, by_name);
    for (size_t i = 0; i < count; i++) {
        size_t size = strlen(names[i]);
        struct stat about;
        if (length + 1 + size < PATH_MAX) {
            path[length] = '/';
            memcpy(path + length + 1, names[i], size + 1);
            if (!stat(path, &about)) {
                if (S_ISDIR(about.st_mode)) {
                    if (depth < DEEPEST) scan(path, length + 1 + size, skip, depth + 1);
                } else if (S_ISREG(about.st_mode)) {
                    put_byte(&found, 1);
                    put_text(&found, path + skip, length + 1 + size - skip);
                    put_wide((uint64_t)about.st_size);
                    put_wide((uint64_t)MODIFIED(about).tv_sec * 1000000000u + (uint64_t)MODIFIED(about).tv_nsec);
                }
            }
            path[length] = 0;
        }
        free(names[i]);
    }
    free(names);
    return 0;
}

// Gives the size of the stream, or -1 if there's no such folder.
int64_t cinchweb_files_scan(const char *folder, int64_t size) {
    char path[PATH_MAX];
    if (size <= 0 || size >= PATH_MAX) return -1;
    memcpy(path, folder, (size_t)size);
    path[size] = 0;
    free(found.data);
    found = (struct stream){0};
    if (scan(path, (size_t)size, (size_t)size + 1, 0)) return -1;
    put_byte(&found, 0);
    return found.failed ? -1 : (int64_t)found.size;
}

int64_t cinchweb_files_take(char *to) { return take_stream(&found, to); }

// A number that's different when a file, or any file below a folder, has changed. `name` ends
// with a zero.
int64_t cinchweb_files_mark(const char *name) {
    uint64_t hash = 14695981039346656037u;
    struct stat about;
    if (cinchweb_files_scan(name, (int64_t)strlen(name)) < 0) {
        found.size = 0;
        if (stat(name, &about)) return 0;
        put_wide((uint64_t)about.st_size);
        put_wide((uint64_t)MODIFIED(about).tv_sec * 1000000000u + (uint64_t)MODIFIED(about).tv_nsec);
    }
    for (size_t i = 0; i < found.size; i++) hash = (hash ^ (unsigned char)found.data[i]) * 1099511628211u;
    return (int64_t)hash;
}

// Copy a file and the time of its last change. Both names end with a zero. The new file
// appears complete or not at all.
int64_t cinchweb_files_copy(const char *from, const char *to) {
    char part[PATH_MAX], buffer[65536];
    struct stat about;
    if (snprintf(part, sizeof part, "%s.part", to) >= (int)sizeof part) return -1;
    int in = open(from, O_RDONLY | O_CLOEXEC);
    if (in < 0) return -1;
    int out = fstat(in, &about) ? -1 : open(part, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    if (out < 0) {
        close(in);
        return -1;
    }
    ssize_t n;
    int failed = 0;
    while (!failed && (n = read(in, buffer, sizeof buffer)) != 0) {
        if (n < 0) failed = errno != EINTR;
        for (ssize_t done = 0; !failed && done < n;) {
            ssize_t wrote = write(out, buffer + done, (size_t)(n - done));
            if (wrote > 0) done += wrote;
            else failed = errno != EINTR;
        }
    }
    struct timespec times[2] = {MODIFIED(about), MODIFIED(about)};
    failed |= futimens(out, times);
    failed |= close(out);
    close(in);
    if (failed || rename(part, to)) {
        unlink(part);
        return -1;
    }
    return 0;
}

// Removes a folder if it's empty.
int64_t cinchweb_files_remove_empty(int64_t name) { return rmdir((const char *)name); }

int64_t cinchweb_files_pause(int64_t millis) {
    struct timespec left = {millis / 1000, millis % 1000 * 1000000};
    return nanosleep(&left, NULL); // a signal ends it early, which is what a caller wants
}

// Write to the terminal: 1 is the output, and 2 is for what's wrong.
int64_t cinchweb_files_say(int64_t which, const char *words, int64_t size) {
    while (size > 0) {
        ssize_t wrote = write((int)which, words, (size_t)size);
        if (wrote < 0 && errno != EINTR) return -1;
        if (wrote > 0) words += wrote, size -= wrote;
    }
    return 0;
}

// Write a line to the log of a server, which is the output for what's wrong. A thousand open
// pages can have the same trouble, so a line that comes again within ten seconds is counted.
int64_t cinchweb_files_log(const char *line, int64_t size) {
    static char last[512];
    static int64_t length = -1, more;
    static time_t since;
    size_t start = size < (int64_t)sizeof last ? (size_t)size : sizeof last;
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    if (size == length && !memcmp(line, last, start) && now.tv_sec - since < 10) {
        more++;
        return 0;
    }
    if (more) {
        char count[64];
        cinchweb_files_say(2, count, snprintf(count, sizeof count, "(%lld more like this)\n", (long long)more));
    }
    memcpy(last, line, start);
    length = size;
    more = 0;
    since = now.tv_sec;
    return cinchweb_files_say(2, line, size);
}

int64_t cinchweb_files_is_terminal(int64_t which) { return isatty((int)which); }

// The path of the program that's running, with its links followed. Gives its length.
int64_t cinchweb_files_program(char *to, int64_t room) {
    char path[PATH_MAX], whole[PATH_MAX];
#ifdef __APPLE__
    uint32_t size = sizeof path;
    if (_NSGetExecutablePath(path, &size)) return -1;
#else
    ssize_t size = readlink("/proc/self/exe", path, sizeof path - 1);
    if (size < 0) return -1;
    path[size] = 0;
#endif
    if (!realpath(path, whole)) return -1;
    size_t length = strlen(whole);
    if ((int64_t)length > room) return -1;
    memcpy(to, whole, length);
    return (int64_t)length;
}

// The children that run. A negative number is a child with a group of its own, which has all
// that it starts.
enum { MOST = 64 };
static volatile sig_atomic_t running[MOST];

static void change(pid_t from, pid_t to) {
    for (int i = 0; i < MOST; i++) {
        if (running[i] != from) continue;
        running[i] = to;
        return;
    }
}

static pid_t with_group(pid_t child) {
    for (int i = 0; i < MOST; i++)
        if (running[i] == -child) return -child;
    return child;
}

static void pass_on(int signal) {
    for (int i = 0; i < MOST; i++)
        if (running[i]) kill((pid_t)running[i], SIGTERM);
    _exit(128 + signal);
}

// The exit status of a child, with 128 and the signal if one ended it, or -1 while it runs.
int64_t cinchweb_files_ended(int64_t child) {
    int status;
    pid_t which = waitpid((pid_t)child, &status, WNOHANG);
    if (which == 0) return -1;
    change(with_group((pid_t)child), 0);
    if (which < 0) return 0;
    return WIFSIGNALED(status) ? 128 + WTERMSIG(status) : WEXITSTATUS(status);
}

// Start a program that shares our input and output, and ends when we do. The words end with a
// zero each, and there's one more zero at the end. Gives its number, or -1.
int64_t cinchweb_files_start(char *words, const char *folder, int64_t group) {
    char *arguments[256];
    int count = 0;
    for (char *word = words; *word && count < 255; word += strlen(word) + 1) arguments[count++] = word;
    arguments[count] = NULL;
    if (!count) return -1;
    pid_t child = fork();
    if (child < 0) return -1;
    if (child == 0) {
        signal(SIGTERM, SIG_DFL);
        signal(SIGINT, SIG_DFL);
        signal(SIGHUP, SIG_DFL);
        if (group) setpgid(0, 0);
#ifdef __linux__
        prctl(PR_SET_PDEATHSIG, SIGTERM);
#endif
        if (!*folder || !chdir(folder)) execvp(arguments[0], arguments);
        fprintf(stderr, "%s: %s\n", arguments[0], strerror(errno));
        _exit(127);
    }
    if (group) setpgid(child, child);
    change(0, group ? -child : child);
    signal(SIGTERM, pass_on);
    signal(SIGINT, pass_on);
    signal(SIGHUP, pass_on);
    return child;
}

// End this program.
int64_t cinchweb_files_leave(int64_t status) {
    exit((int)status);
}

// Ask a program that was started to end, and make it end if it doesn't. If it has a group,
// this waits for all of it.
int64_t cinchweb_files_stop(int64_t child) {
    pid_t whom = with_group((pid_t)child);
    int ended = 0;
    kill(whom, SIGTERM);
    for (int i = 0; !ended || (whom < 0 && !kill(whom, 0)); i++) {
        if (i == 300) kill(whom, SIGKILL);
        nanosleep(&(struct timespec){0, 10000000}, NULL);
        ended = ended || waitpid((pid_t)child, NULL, WNOHANG);
    }
    change(whom, 0);
    return 0;
}
