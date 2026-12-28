// The script that starts Chrome, as a part of programs that import cinchweb/chrome.
#include <signal.h>
#include <stdint.h>
#include <string.h>

static const char script[] = {
#embed "chrome.sh"
};

int64_t cinchweb_chrome_script_size(int64_t unused) {
    (void)unused;
    return sizeof script;
}
int64_t cinchweb_chrome_script_copy(int64_t to) {
    memcpy((char *)to, script, sizeof script);
    return 0;
}

// If Chrome ends while we tell it something, that's a mistake to report, and not our end too.
int64_t cinchweb_chrome_may_end(int64_t unused) {
    (void)unused;
    signal(SIGPIPE, SIG_IGN);
    return 0;
}
