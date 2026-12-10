// ou-input: tiny input/desktop helper for Open Use on Linux.
//
// Same contract as the macOS helper: one JSON request per line on stdin, one JSON
// response per line on stdout. Coordinates are global points with the top-left of the
// primary display at (0,0) — the same space Electron reports.
//
// Two backends, picked at runtime:
//   x11    XTest/XWarpPointer + EWMH. Full feature set. Works on Xorg and on XWayland,
//          but XTest events only reach X11 clients, so it cannot drive native Wayland apps.
//   uinput A kernel-level virtual pointer + keyboard (/dev/uinput). Reach is decided by the
//          compositor rather than by X, so it drives X11 *and* Wayland clients. Needs write
//          access to /dev/uinput (root, or a udev rule granting the `input` group).
//
// `auto` prefers uinput when /dev/uinput is writable, because that is the only thing that
// works for every client on a Wayland session, and falls back to x11 otherwise.

#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <time.h>
#include <stdint.h>
#include <pthread.h>

#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/Xatom.h>
#include <X11/keysym.h>
#include <X11/extensions/XTest.h>
#include <dlfcn.h>

#include <linux/uinput.h>
#include <sys/ioctl.h>

// ---------------------------------------------------------------- small utilities

static void sleep_ms(int ms) {
    if (ms <= 0) return;
    struct timespec ts = { ms / 1000, (long)(ms % 1000) * 1000000L };
    nanosleep(&ts, NULL);
}

static void json_escape(const char *in, char *out, size_t cap) {
    size_t o = 0;
    for (const char *p = in; *p && o + 7 < cap; p++) {
        unsigned char c = (unsigned char)*p;
        if (c == '"' || c == '\\') { out[o++] = '\\'; out[o++] = (char)c; }
        else if (c == '\n') { out[o++] = '\\'; out[o++] = 'n'; }
        else if (c == '\t') { out[o++] = '\\'; out[o++] = 't'; }
        else if (c == '\r') { out[o++] = '\\'; out[o++] = 'r'; }
        else if (c < 0x20) { o += (size_t)snprintf(out + o, cap - o, "\\u%04x", c); }
        else out[o++] = (char)c;
    }
    out[o] = 0;
}

// Minimal flat-object JSON reader. Requests are produced by JSON.stringify on our own
// side, so a scanner over the top level is enough; nested objects are skipped by depth.
typedef struct { const char *s; } J;

static const char *j_find_key(const char *json, const char *key) {
    char pat[128];
    snprintf(pat, sizeof pat, "\"%s\"", key);
    size_t plen = strlen(pat);
    const char *p = json;
    while ((p = strstr(p, pat))) {
        const char *q = p + plen;
        while (*q == ' ' || *q == '\t') q++;
        if (*q == ':') {
            q++;
            while (*q == ' ' || *q == '\t') q++;
            return q;
        }
        p = q;
    }
    return NULL;
}

static int j_get_str(const char *json, const char *key, char *out, size_t cap) {
    if (!out || cap == 0) return 0;
    out[0] = 0;
    const char *v = j_find_key(json, key);
    if (!v) return 0;
    if (*v == 'n') return 0; // null
    if (*v != '"') return 0;
    v++;
    size_t o = 0;
    while (*v && *v != '"' && o + 5 < cap) {
        if (*v == '\\' && v[1]) {
            v++;
            switch (*v) {
                case 'n': out[o++] = '\n'; break;
                case 't': out[o++] = '\t'; break;
                case 'r': out[o++] = '\r'; break;
                case 'b': out[o++] = '\b'; break;
                case 'f': out[o++] = '\f'; break;
                case '/': out[o++] = '/'; break;
                case '"': out[o++] = '"'; break;
                case '\\': out[o++] = '\\'; break;
                case 'u': {
                    unsigned cp = 0;
                    for (int i = 0; i < 4 && isxdigit((unsigned char)v[1 + i]); i++) {
                        char h = v[1 + i];
                        cp = cp * 16 + (unsigned)(isdigit((unsigned char)h) ? h - '0' : (tolower((unsigned char)h) - 'a' + 10));
                    }
                    v += 4;
                    if (cp >= 0xD800 && cp <= 0xDBFF) {
                        // Surrogate pair: consume "\uXXXX" and rebuild the code point.
                        if (v[1] == '\\' && v[2] == 'u') {
                            unsigned lo = 0;
                            for (int i = 0; i < 4; i++) {
                                char h = v[3 + i];
                                if (!isxdigit((unsigned char)h)) { lo = 0; break; }
                                lo = lo * 16 + (unsigned)(isdigit((unsigned char)h) ? h - '0' : (tolower((unsigned char)h) - 'a' + 10));
                            }
                            if (lo >= 0xDC00 && lo <= 0xDFFF) {
                                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                                v += 6;
                            }
                        }
                    }
                    if (cp < 0x80) out[o++] = (char)cp;
                    else if (cp < 0x800) { out[o++] = (char)(0xC0 | (cp >> 6)); out[o++] = (char)(0x80 | (cp & 0x3F)); }
                    else if (cp < 0x10000) { out[o++] = (char)(0xE0 | (cp >> 12)); out[o++] = (char)(0x80 | ((cp >> 6) & 0x3F)); out[o++] = (char)(0x80 | (cp & 0x3F)); }
                    else { out[o++] = (char)(0xF0 | (cp >> 18)); out[o++] = (char)(0x80 | ((cp >> 12) & 0x3F)); out[o++] = (char)(0x80 | ((cp >> 6) & 0x3F)); out[o++] = (char)(0x80 | (cp & 0x3F)); }
                    break;
                }
                default: out[o++] = *v; break;
            }
            v++;
        } else {
            out[o++] = *v++;
        }
    }
    out[o] = 0;
    return 1;
}

static double j_get_num(const char *json, const char *key, double dflt, int *found) {
    const char *v = j_find_key(json, key);
    if (!v) { if (found) *found = 0; return dflt; }
    char *end = NULL;
    double d = strtod(v, &end);
    if (end == v) { if (found) *found = 0; return dflt; }
    if (found) *found = 1;
    return d;
}

static int j_get_bool(const char *json, const char *key, int dflt) {
    const char *v = j_find_key(json, key);
    if (!v) return dflt;
    if (!strncmp(v, "true", 4)) return 1;
    if (!strncmp(v, "false", 5)) return 0;
    return dflt;
}

// Echo ids back exactly as sent: our JS sends a number, so a quoted-only reader
// would answer "id":null and the caller would never match the response.
static void j_get_raw(const char *json, const char *key, char *out, size_t cap) {
    out[0] = 0;
    const char *v = j_find_key(json, key);
    if (!v) return;
    if (*v == '"') { j_get_str(json, key, out, cap); return; }
    size_t o = 0;
    while (*v && *v != ',' && *v != '}' && *v != ']' && o + 1 < cap) out[o++] = *v++;
    out[o] = 0;
    while (o && (out[o - 1] == ' ' || out[o - 1] == '\t')) out[--o] = 0;
}

// Read a top-level array of strings, e.g. "modifiers":["shift","cmd"].
static int j_get_str_array(const char *json, const char *key, char items[][32], int max) {
    const char *v = j_find_key(json, key);
    if (!v || *v != '[') return 0;
    v++;
    int n = 0;
    while (*v && *v != ']' && n < max) {
        while (*v == ' ' || *v == ',' || *v == '\t' || *v == '\n') v++;
        if (*v != '"') break;
        size_t o = 0;
        v++;
        while (*v && *v != '"' && o < 31) items[n][o++] = *v++;
        items[n][o] = 0;
        if (*v == '"') v++;
        n++;
    }
    return n;
}

// ---------------------------------------------------------------- run a shell command, capture output

static int run_cmd(const char *cmd, char *out, size_t cap, int timeout_ms) {
    if (out && cap) out[0] = 0;
    FILE *p = popen(cmd, "r");
    if (!p) return -1;
    size_t o = 0;
    int c;
    while ((c = fgetc(p)) != EOF && o + 1 < cap) out[o++] = (char)c;
    if (out) out[o] = 0;
    (void)timeout_ms;
    int st = pclose(p);
    return st;
}

// ---------------------------------------------------------------- uinput backend

#define UI_SCALE_MIN 0
#define UI_SCALE_MAX 32767

static int ui_pointer = -1;
static int ui_keyboard = -1;

static int ui_write(int fd, const struct input_event *ev) {
    if (fd < 0) return -1;
    return write(fd, ev, sizeof *ev) == (ssize_t)sizeof *ev ? 0 : -1;
}

static void ui_syn(int fd) {
    struct input_event ev;
    memset(&ev, 0, sizeof ev);
    ev.type = EV_SYN;
    ev.code = SYN_REPORT;
    ui_write(fd, &ev);
}

static int ui_emit(int fd, int type, int code, int value) {
    struct input_event ev;
    memset(&ev, 0, sizeof ev);
    ev.type = (uint16_t)type;
    ev.code = (uint16_t)code;
    ev.value = value;
    return ui_write(fd, &ev);
}

static void ui_abs(int fd, int code, int v, int max) {
    if (v < 0) v = 0;
    if (v > max) v = max;
    ui_emit(fd, EV_ABS, code, v);
}

// Absolute position for a uinput pointer. The device reports 0..32767 and the
// compositor maps that across the whole desktop, so this is resolution independent.
static void ui_move(int fd, double x, double y, double sx, double sy) {
    ui_abs(fd, ABS_X, (int)lround((x / (sx > 1 ? sx - 1 : 1)) * UI_SCALE_MAX), UI_SCALE_MAX);
    ui_abs(fd, ABS_Y, (int)lround((y / (sy > 1 ? sy - 1 : 1)) * UI_SCALE_MAX), UI_SCALE_MAX);
    ui_syn(fd);
}

static void ui_click(int fd, double x, double y, double sx, double sy, int button, int count) {
    int code = button == 3 || button == 'r' ? BTN_RIGHT : button == 2 ? BTN_MIDDLE : BTN_LEFT;
    ui_move(fd, x, y, sx, sy);
    sleep_ms(12);
    for (int i = 0; i < (count > 0 ? count : 1); i++) {
        ui_emit(fd, EV_KEY, code, 1);
        ui_syn(fd);
        sleep_ms(12);
        ui_emit(fd, EV_KEY, code, 0);
        ui_syn(fd);
        if (i + 1 < count) sleep_ms(40);
    }
}

static void ui_drag(int fd, double fx, double fy, double tx, double ty, double sx, double sy) {
    ui_move(fd, fx, fy, sx, sy);
    sleep_ms(40);
    ui_emit(fd, EV_KEY, BTN_LEFT, 1);
    ui_syn(fd);
    int steps = 24;
    for (int i = 1; i <= steps; i++) {
        double t = (double)i / steps;
        double e = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2;
        ui_move(fd, fx + (tx - fx) * e, fy + (ty - fy) * e, sx, sy);
        sleep_ms(8);
    }
    sleep_ms(30);
    ui_emit(fd, EV_KEY, BTN_LEFT, 0);
    ui_syn(fd);
}

static void ui_scroll(int fd, int dx, int dy) {
    // Positive dy means "scroll down", matching the macOS helper (wheel1 = -dy).
    int n = abs(dy) > abs(dx) ? abs(dy) : abs(dx);
    if (n < 1) n = 1;
    for (int i = 0; i < n; i++) {
        if (dy) ui_emit(fd, EV_REL, REL_WHEEL, dy > 0 ? -1 : 1);
        if (dx) ui_emit(fd, EV_REL, REL_HWHEEL, dx > 0 ? 1 : -1);
        ui_syn(fd);
        sleep_ms(16);
    }
}

// US-layout keycodes. Returns 0 when the character has no simple key.
static int ui_char_key(unsigned char c, int *shift) {
    *shift = 0;
    if (c >= 'a' && c <= 'z') return 30 + (c - 'a');
    if (c >= 'A' && c <= 'Z') { *shift = 1; return 30 + (c - 'A'); }
    if (c >= '1' && c <= '9') return 2 + (c - '1');
    if (c == '0') return 11;
    switch (c) {
        case ' ': return 57;
        case '\n': return 28;
        case '\t': return 15;
        case '-': return 12;  case '_': *shift = 1; return 12;
        case '=': return 13;  case '+': *shift = 1; return 13;
        case '[': return 26;  case '{': *shift = 1; return 26;
        case ']': return 27;  case '}': *shift = 1; return 27;
        case ';': return 39;  case ':': *shift = 1; return 39;
        case '\'': return 40; case '"': *shift = 1; return 40;
        case '`': return 41;  case '~': *shift = 1; return 41;
        case '\\': return 43; case '|': *shift = 1; return 43;
        case ',': return 51;  case '<': *shift = 1; return 51;
        case '.': return 52;  case '>': *shift = 1; return 52;
        case '/': return 53;  case '?': *shift = 1; return 53;
        case '!': *shift = 1; return 2;
        case '@': *shift = 1; return 3;
        case '#': *shift = 1; return 4;
        case '$': *shift = 1; return 5;
        case '%': *shift = 1; return 6;
        case '^': *shift = 1; return 7;
        case '&': *shift = 1; return 8;
        case '*': *shift = 1; return 9;
        case '(': *shift = 1; return 10;
        case ')': *shift = 1; return 11;
        default: return 0;
    }
}

static void ui_key(int fd, int code, int down) {
    ui_emit(fd, EV_KEY, code, down ? 1 : 0);
    ui_syn(fd);
}

static int ui_type_text(const char *text, char *err, size_t errcap) {
    for (const unsigned char *p = (const unsigned char *)text; *p; p++) {
        int shift = 0;
        int code = ui_char_key(*p, &shift);
        if (!code) {
            snprintf(err, errcap, "This backend types plain ASCII only; character U+%04X needs the x11 backend or a clipboard paste.", *p);
            return -1;
        }
        if (shift) ui_key(ui_keyboard, KEY_LEFTSHIFT, 1);
        ui_key(ui_keyboard, code, 1);
        ui_key(ui_keyboard, code, 0);
        if (shift) ui_key(ui_keyboard, KEY_LEFTSHIFT, 0);
        sleep_ms(4);
    }
    return 0;
}

static int open_uinput(void) {
    if (ui_pointer >= 0) return 0;
    const char *dev = getenv("OU_UINPUT_DEV") ? getenv("OU_UINPUT_DEV") : "/dev/uinput";
    int fd = open(dev, O_WRONLY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) return -1;

    struct uinput_abs_setup abs = { 0 };
    ioctl(fd, UI_SET_EVBIT, EV_KEY);
    ioctl(fd, UI_SET_EVBIT, EV_ABS);
    ioctl(fd, UI_SET_EVBIT, EV_REL);
    ioctl(fd, UI_SET_EVBIT, EV_SYN);
    ioctl(fd, UI_SET_KEYBIT, BTN_LEFT);
    ioctl(fd, UI_SET_KEYBIT, BTN_RIGHT);
    ioctl(fd, UI_SET_KEYBIT, BTN_MIDDLE);
    ioctl(fd, UI_SET_RELBIT, REL_WHEEL);
    ioctl(fd, UI_SET_RELBIT, REL_HWHEEL);
    ioctl(fd, UI_SET_ABSBIT, ABS_X);
    ioctl(fd, UI_SET_ABSBIT, ABS_Y);

    memset(&abs, 0, sizeof abs);
    abs.code = ABS_X;
    abs.absinfo.minimum = UI_SCALE_MIN;
    abs.absinfo.maximum = UI_SCALE_MAX;
    ioctl(fd, UI_ABS_SETUP, &abs);
    memset(&abs, 0, sizeof abs);
    abs.code = ABS_Y;
    abs.absinfo.minimum = UI_SCALE_MIN;
    abs.absinfo.maximum = UI_SCALE_MAX;
    ioctl(fd, UI_ABS_SETUP, &abs);

    struct uinput_setup setup;
    memset(&setup, 0, sizeof setup);
    snprintf(setup.name, UINPUT_MAX_NAME_SIZE, "openuse-pointer");
    setup.id.bustype = BUS_USB;
    setup.id.vendor = 0x4f55;
    setup.id.product = 0x0001;
    if (ioctl(fd, UI_DEV_SETUP, &setup) < 0) { close(fd); return -1; }
    if (ioctl(fd, UI_DEV_CREATE) < 0) { close(fd); return -1; }

    int kfd = open(dev, O_WRONLY | O_NONBLOCK | O_CLOEXEC);
    if (kfd < 0) { close(fd); return -1; }
    ioctl(kfd, UI_SET_EVBIT, EV_KEY);
    ioctl(kfd, UI_SET_EVBIT, EV_SYN);
    for (int code = 1; code <= KEY_MAX; code++) ioctl(kfd, UI_SET_KEYBIT, code);
    struct uinput_setup ksetup;
    memset(&ksetup, 0, sizeof ksetup);
    snprintf(ksetup.name, UINPUT_MAX_NAME_SIZE, "openuse-keyboard");
    ksetup.id.bustype = BUS_USB;
    ksetup.id.vendor = 0x4f55;
    ksetup.id.product = 0x0002;
    if (ioctl(kfd, UI_DEV_SETUP, &ksetup) < 0) { close(kfd); close(fd); return -1; }
    if (ioctl(kfd, UI_DEV_CREATE) < 0) { close(kfd); close(fd); return -1; }

    ui_pointer = fd;
    ui_keyboard = kfd;
    sleep_ms(120); // let the compositor pick up the new devices
    return 0;
}

// ---------------------------------------------------------------- x11 backend

static Display *dpy = NULL;

static Display *xopen(void) {
    if (dpy) return dpy;
    if (!getenv("DISPLAY")) return NULL;
    dpy = XOpenDisplay(NULL);
    if (dpy) {
        int ev, er, maj, min;
        if (!XTestQueryExtension(dpy, &ev, &er, &maj, &min)) {
            // No XTest: input injection is unavailable, but window/desktop queries still work.
        }
    }
    return dpy;
}

static void x_pointer(int *x, int *y) {
    *x = *y = 0;
    Display *d = xopen();
    if (!d) return;
    Window root = DefaultRootWindow(d), child, wroot;
    int wx, wy; unsigned mask;
    XQueryPointer(d, root, &wroot, &child, x, y, &wx, &wy, &mask);
    XFlush(d);
}

static void x_move(double x, double y) {
    Display *d = xopen();
    if (!d) return;
    XTestFakeMotionEvent(d, -1, (int)lround(x), (int)lround(y), CurrentTime);
    XFlush(d);
}

static void x_glide(double tx, double ty) {
    int sx, sy;
    x_pointer(&sx, &sy);
    int steps = 18;
    for (int i = 1; i <= steps; i++) {
        double t = (double)i / steps;
        double e = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2;
        x_move(sx + (tx - sx) * e, sy + (ty - sy) * e);
        sleep_ms(10);
    }
}

static void x_button(int button, int down) {
    Display *d = xopen();
    if (!d) return;
    int b = button == 3 || button == 'r' ? 3 : button == 2 ? 2 : 1;
    XTestFakeButtonEvent(d, b, down ? True : False, CurrentTime);
    XFlush(d);
}

static void x_click(double x, double y, int button, int count, int restore) {
    int hx, hy;
    x_pointer(&hx, &hy);
    if (restore) x_move(x, y); else x_glide(x, y);
    sleep_ms(restore ? 12 : 30);
    for (int i = 0; i < (count > 0 ? count : 1); i++) {
        x_button(button, 1);
        sleep_ms(18);
        x_button(button, 0);
        if (i + 1 < count) sleep_ms(50);
    }
    if (restore) { sleep_ms(15); XWarpPointer(xopen(), None, DefaultRootWindow(xopen()), 0, 0, 0, 0, hx, hy); XFlush(xopen()); }
}

static void x_drag(double fx, double fy, double tx, double ty, int restore) {
    int hx, hy;
    x_pointer(&hx, &hy);
    x_move(fx, fy);
    sleep_ms(40);
    x_button(1, 1);
    int steps = 24;
    for (int i = 1; i <= steps; i++) {
        double t = (double)i / steps;
        x_move(fx + (tx - fx) * t, fy + (ty - fy) * t);
        sleep_ms(8);
    }
    sleep_ms(25);
    x_button(1, 0);
    if (restore) { sleep_ms(15); XWarpPointer(xopen(), None, DefaultRootWindow(xopen()), 0, 0, 0, 0, hx, hy); XFlush(xopen()); }
}

static void x_scroll(int dx, int dy) {
    Display *d = xopen();
    if (!d) return;
    int n = abs(dy > 0 ? dy : dx);
    for (int i = 0; i < (n > 0 ? n : 1); i++) {
        if (dy) { int b = dy > 0 ? 5 : 4; XTestFakeButtonEvent(d, b, True, CurrentTime); XTestFakeButtonEvent(d, b, False, CurrentTime); }
        if (dx) { int b = dx > 0 ? 7 : 6; XTestFakeButtonEvent(d, b, True, CurrentTime); XTestFakeButtonEvent(d, b, False, CurrentTime); }
        XFlush(d);
        sleep_ms(16);
    }
}

// Keysym for a key name in a combo, e.g. "return", "f5", "a", "left".
static KeySym name_to_keysym(const char *name) {
    if (!name || !*name) return NoSymbol;
    if (strlen(name) == 1) {
        char up[2] = { (char)toupper((unsigned char)name[0]), 0 };
        KeySym ks = XStringToKeysym(up);
        if (ks != NoSymbol) return ks;
    }
    static const struct { const char *alias; const char *keysym; } aliases[] = {
        {"return", "Return"}, {"enter", "Return"}, {"esc", "Escape"}, {"escape", "Escape"},
        {"tab", "Tab"}, {"space", "space"}, {"backspace", "BackSpace"}, {"delete", "Delete"},
        {"del", "Delete"}, {"home", "Home"}, {"end", "End"}, {"pageup", "Page_Up"}, {"pgup", "Page_Up"},
        {"pagedown", "Page_Down"}, {"pgdn", "Page_Down"}, {"up", "Up"}, {"down", "Down"},
        {"left", "Left"}, {"right", "Right"}, {"insert", "Insert"}, {"menu", "Menu"},
        {"cmd", "Super_L"}, {"command", "Super_L"}, {"super", "Super_L"}, {"meta", "Super_L"},
        {"win", "Super_L"}, {"ctrl", "Control_L"}, {"control", "Control_L"},
        {"alt", "Alt_L"}, {"option", "Alt_L"}, {"opt", "Alt_L"}, {"shift", "Shift_L"},
        {"plus", "plus"}, {"minus", "minus"}, {"equal", "equal"}, {"comma", "comma"},
        {"period", "period"}, {"slash", "slash"}, {"backslash", "backslash"},
        {"semicolon", "semicolon"}, {"apostrophe", "apostrophe"}, {"grave", "grave"},
        {"bracketleft", "bracketleft"}, {"bracketright", "bracketright"},
        {NULL, NULL},
    };
    for (int i = 0; aliases[i].alias; i++) if (!strcasecmp(name, aliases[i].alias)) return XStringToKeysym(aliases[i].keysym);
    KeySym ks = XStringToKeysym(name);
    if (ks != NoSymbol) return ks;
    // f1..f12 and anything else lower-case with a capital first letter.
    char buf[32];
    snprintf(buf, sizeof buf, "%s", name);
    if (buf[0] >= 'a' && buf[0] <= 'z') buf[0] = (char)toupper((unsigned char)buf[0]);
    return XStringToKeysym(buf);
}

static int parser_modifier(const char *m) {
    if (!strcasecmp(m, "shift")) return ShiftMask;
    if (!strcasecmp(m, "ctrl") || !strcasecmp(m, "control")) return ControlMask;
    if (!strcasecmp(m, "alt") || !strcasecmp(m, "option") || !strcasecmp(m, "opt")) return Mod1Mask;
    if (!strcasecmp(m, "cmd") || !strcasecmp(m, "command") || !strcasecmp(m, "super") ||
        !strcasecmp(m, "meta") || !strcasecmp(m, "win")) return Mod4Mask;
    return 0;
}

static int name_to_keycode(Display *d, const char *name, int *need_shift) {
    *need_shift = 0;
    if (strlen(name) == 1 && name[0] >= 'A' && name[0] <= 'Z') {
        *need_shift = 1;
        KeyCode kc = XKeysymToKeycode(d, XStringToKeysym(name) ? XStringToKeysym((char[]){ (char)tolower((unsigned char)name[0]), 0 }) : NoSymbol);
        return kc;
    }
    KeySym ks = name_to_keysym(name);
    if (ks == NoSymbol) return 0;
    return XKeysymToKeycode(d, ks);
}

// Type a UTF-8 string by re-binding a spare keycode to each code point in turn. This is
// how xdotool types characters that have no key on the current layout.
static int x_type_text(const char *s, char *err, size_t errcap) {
    Display *d = xopen();
    if (!d) { snprintf(err, errcap, "No X display."); return -1; }
    int min_kc = 8, max_kc = 255;
    XDisplayKeycodes(d, &min_kc, &max_kc);
    KeyCode spare = (KeyCode)max_kc;
    KeySym saved[1];
    int per = 0;
    KeySym *orig = XGetKeyboardMapping(d, spare, 1, &per);
    saved[0] = orig && per > 0 ? orig[0] : NoSymbol;
    if (orig) XFree(orig);

    int rc = 0;
    const unsigned char *p = (const unsigned char *)s;
    while (*p) {
        unsigned cp = 0;
        int extra = 0;
        if (*p < 0x80) { cp = *p; extra = 0; }
        else if ((*p & 0xE0) == 0xC0) { cp = *p & 0x1F; extra = 1; }
        else if ((*p & 0xF0) == 0xE0) { cp = *p & 0x0F; extra = 2; }
        else if ((*p & 0xF8) == 0xF0) { cp = *p & 0x07; extra = 3; }
        else { p++; continue; }
        for (int i = 1; i <= extra; i++) { if (!p[i]) { extra = 0; break; } cp = (cp << 6) | (p[i] & 0x3F); }
        p += 1 + extra;

        // Plain ASCII with a real key is faster and leaves the layout alone.
        if (cp < 0x80) {
            int shift = 0;
            KeyCode kc = 0;
            KeySym want = (cp == ' ') ? XK_space : XStringToKeysym((char[]){ (char)tolower((int)cp), 0 });
            if (cp >= 'A' && cp <= 'Z') { shift = 1; kc = XKeysymToKeycode(d, XStringToKeysym((char[]){ (char)tolower((int)cp), 0 })); }
            else kc = XKeysymToKeycode(d, want);
            if (kc) {
                if (shift) XTestFakeKeyEvent(d, XKeysymToKeycode(d, XK_Shift_L), True, CurrentTime);
                XTestFakeKeyEvent(d, kc, True, CurrentTime);
                XTestFakeKeyEvent(d, kc, False, CurrentTime);
                if (shift) XTestFakeKeyEvent(d, XKeysymToKeycode(d, XK_Shift_L), False, CurrentTime);
                XFlush(d);
                sleep_ms(4);
                continue;
            }
        }
        KeySym ks = cp < 0x100 ? (KeySym)cp : (KeySym)(0x01000000 | cp);
        KeySym mapping[1] = { ks };
        XChangeKeyboardMapping(d, spare, 1, mapping, 1);
        XSync(d, False);
        sleep_ms(6);
        XTestFakeKeyEvent(d, spare, True, CurrentTime);
        XTestFakeKeyEvent(d, spare, False, CurrentTime);
        XSync(d, False);
        sleep_ms(6);
    }
    KeySym restore[1] = { saved[0] };
    XChangeKeyboardMapping(d, spare, 1, restore, 1);
    XSync(d, False);
    XFlush(d);
    return rc;
}

static int x_press_combo(const char *combo, char *err, size_t errcap) {
    Display *d = xopen();
    if (!d) { snprintf(err, errcap, "No X display."); return -1; }
    char buf[256];
    snprintf(buf, sizeof buf, "%s", combo);
    char *parts[16];
    int n = 0;
    for (char *tok = strtok(buf, "+"); tok && n < 16; tok = strtok(NULL, "+")) parts[n++] = tok;
    if (n == 0) return 0;

    unsigned mods = 0;
    KeyCode codes[16];
    int ncodes = 0, nmods = 0;
    for (int i = 0; i < n; i++) {
        int shift = 0;
        // A modifier named on its own is a modifier; the final token is the key.
        if (i + 1 < n) {
            int m = parser_modifier(parts[i]);
            if (m) { mods |= (unsigned)m; nmods++; continue; }
        }
        KeyCode kc = name_to_keycode(d, parts[i], &shift);
        if (!kc) { snprintf(err, errcap, "Unknown key \"%s\".", parts[i]); return -1; }
        if (shift) mods |= ShiftMask;
        codes[ncodes++] = kc;
    }
    if (!ncodes) { snprintf(err, errcap, "No key in \"%s\".", combo); return -1; }

    KeyCode mod_codes[8];
    int nm = 0;
    if (mods & ShiftMask) mod_codes[nm++] = XKeysymToKeycode(d, XK_Shift_L);
    if (mods & ControlMask) mod_codes[nm++] = XKeysymToKeycode(d, XK_Control_L);
    if (mods & Mod1Mask) mod_codes[nm++] = XKeysymToKeycode(d, XK_Alt_L);
    if (mods & Mod4Mask) mod_codes[nm++] = XKeysymToKeycode(d, XK_Super_L);
    (void)nmods;

    for (int i = 0; i < nm; i++) XTestFakeKeyEvent(d, mod_codes[i], True, CurrentTime);
    XFlush(d);
    sleep_ms(6);
    for (int i = 0; i < ncodes; i++) {
        XTestFakeKeyEvent(d, codes[i], True, CurrentTime);
        XTestFakeKeyEvent(d, codes[i], False, CurrentTime);
        sleep_ms(8);
    }
    for (int i = nm - 1; i >= 0; i--) XTestFakeKeyEvent(d, mod_codes[i], False, CurrentTime);
    XFlush(d);
    return 0;
}

// ---------------------------------------------------------------- EWMH window list

static int x_error_handler(Display *d, XErrorEvent *e) { (void)d; (void)e; return 0; }

typedef struct { Window w; char app[128]; char title[256]; int x, y, w_, h_; long pid; } Win;

static char *get_prop_string(Display *d, Window w, Atom prop) {
    Atom type; int fmt; unsigned long n, after; unsigned char *data = NULL;
    static char buf[512];
    buf[0] = 0;
    if (XGetWindowProperty(d, w, prop, 0, 1024, False, AnyPropertyType, &type, &fmt, &n, &after, &data) == Success && data) {
        if (fmt == 8) snprintf(buf, sizeof buf, "%.*s", (int)(n < sizeof buf - 1 ? n : sizeof buf - 1), (char *)data);
        XFree(data);
    }
    return buf;
}

static long get_prop_long(Display *d, Window w, Atom prop, long dflt) {
    Atom type; int fmt; unsigned long n, after; unsigned char *data = NULL;
    long v = dflt;
    if (XGetWindowProperty(d, w, prop, 0, 1, False, AnyPropertyType, &type, &fmt, &n, &after, &data) == Success && data) {
        if (fmt == 32) v = *(long *)data;
        XFree(data);
    }
    return v;
}

static int x_list_windows(Win *out, int max) {
    Display *d = xopen();
    if (!d) return 0;
    XSetErrorHandler(x_error_handler);
    Atom net_client = XInternAtom(d, "_NET_CLIENT_LIST", True);
    Atom net_name = XInternAtom(d, "_NET_WM_NAME", True);
    Atom net_pid = XInternAtom(d, "_NET_WM_PID", True);
    Atom net_type = XInternAtom(d, "_NET_WM_WINDOW_TYPE", True);
    Atom type_normal = XInternAtom(d, "_NET_WM_WINDOW_TYPE_NORMAL", True);
    Atom type_dialog = XInternAtom(d, "_NET_WM_WINDOW_TYPE_DIALOG", True);

    Atom type; int fmt; unsigned long n, after; unsigned char *data = NULL;
    if (XGetWindowProperty(d, DefaultRootWindow(d), net_client, 0, 4096, False, XA_WINDOW, &type, &fmt, &n, &after, &data) != Success || !data) return 0;

    Window *list = (Window *)data;
    int count = 0;
    for (unsigned long i = 0; i < n && count < max; i++) {
        Window w = list[i];
        XWindowAttributes a;
        if (!XGetWindowAttributes(d, w, &a)) continue;
        if (a.map_state != IsViewable || a.width < 40 || a.height < 40) continue;
        if (a.override_redirect) continue;

        Atom wt; int wf; unsigned long wn, wafter; unsigned char *wd = NULL;
        int normal = 1;
        if (net_type && XGetWindowProperty(d, w, net_type, 0, 8, False, XA_ATOM, &wt, &wf, &wn, &wafter, &wd) == Success && wd) {
            Atom *types = (Atom *)wd;
            normal = 0;
            for (unsigned long k = 0; k < wn; k++) if (types[k] == type_normal || types[k] == type_dialog) normal = 1;
            XFree(wd);
        }
        if (!normal) continue;

        char title[256] = "";
        if (net_name) {
            char *nm = get_prop_string(d, w, net_name);
            snprintf(title, sizeof title, "%s", nm);
        }
        char cls[128] = "";
        XClassHint hint;
        if (XGetClassHint(d, w, &hint)) {
            snprintf(cls, sizeof cls, "%s", hint.res_name ? hint.res_name : "");
            if (hint.res_name) XFree(hint.res_name);
            if (hint.res_class) XFree(hint.res_class);
        }
        // Our own overlay and window must never look like a usable app window.
        if (!strcasecmp(cls, "open use") || !strcasecmp(cls, "open-use") || !strcasecmp(cls, "openuse")) continue;
        if (!strcmp(title, "Open Use Overlay") || !strcmp(title, "Open Use")) continue;
        if (!title[0] && !cls[0]) continue;

        int gx = 0, gy = 0;
        Window child;
        XTranslateCoordinates(d, w, DefaultRootWindow(d), 0, 0, &gx, &gy, &child);

        Win *o = &out[count++];
        o->w = w;
        snprintf(o->app, sizeof o->app, "%s", cls);
        snprintf(o->title, sizeof o->title, "%s", title);
        o->x = gx; o->y = gy; o->w_ = a.width; o->h_ = a.height;
        o->pid = net_pid ? get_prop_long(d, w, net_pid, 0) : 0;
    }
    XFree(data);
    return count;
}

static int x_frontmost(char *app, size_t appcap, char *title, size_t titlecap) {
    Display *d = xopen();
    if (!d) return -1;
    app[0] = title[0] = 0;
    Atom net_active = XInternAtom(d, "_NET_ACTIVE_WINDOW", True);
    Window active = (Window)get_prop_long(d, DefaultRootWindow(d), net_active, 0);
    if (!active) return 0;
    Atom net_name = XInternAtom(d, "_NET_WM_NAME", True);
    if (net_name) snprintf(title, titlecap, "%s", get_prop_string(d, active, net_name));
    XClassHint hint;
    if (XGetClassHint(d, active, &hint)) {
        snprintf(app, appcap, "%s", hint.res_name ? hint.res_name : "");
        if (hint.res_name) XFree(hint.res_name);
        if (hint.res_class) XFree(hint.res_class);
    }
    return 0;
}

// ---------------------------------------------------------------- environment probes

static int is_wayland_session(void) {
    const char *t = getenv("XDG_SESSION_TYPE");
    if (t && !strcasecmp(t, "wayland")) return 1;
    if (t && !strcasecmp(t, "x11")) return 0;
    if (getenv("WAYLAND_DISPLAY")) return 1;
    return 0;
}

static int uinput_writable(void) {
    const char *dev = getenv("OU_UINPUT_DEV") ? getenv("OU_UINPUT_DEV") : "/dev/uinput";
    return access(dev, W_OK) == 0;
}

// The accessibility bus is created on demand by at-spi-bus-launcher, so asking whether
// its name is already owned answers the wrong question: dormant is normal. Ask the bus
// service for its address instead - that activates it when needed, and fails only when
// accessibility is genuinely unavailable. `detail` carries the reason for the UI.
static int atspi_present(char *detail, size_t cap) {
    if (detail && cap) detail[0] = 0;
    if (getenv("AT_SPI_BUS_ADDRESS") && *getenv("AT_SPI_BUS_ADDRESS")) return 1;
    if (!getenv("DBUS_SESSION_BUS_ADDRESS") || !*getenv("DBUS_SESSION_BUS_ADDRESS")) {
        if (detail && cap) snprintf(detail, cap, "no session bus");
        return 0;
    }
    // Try whichever D-Bus client tool this system actually has. A minimal server install
    // often has none of glib's tools, and missing tooling must not read as "access denied".
    static const char *probes[] = {
        "gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus "
        "--method org.a11y.Bus.GetAddress 2>&1",                                 // glib (libglib2.0-bin)
        "busctl --user call org.a11y.Bus /org/a11y/bus org.a11y.Bus GetAddress 2>&1", // systemd
        "dbus-send --session --print-reply --dest=org.a11y.Bus /org/a11y/bus "
        "org.a11y.Bus.GetAddress 2>&1",                                          // dbus
    };
    char out[512];
    int saw_tool = 0;
    for (size_t i = 0; i < sizeof probes / sizeof probes[0]; i++) {
        out[0] = 0;
        int st = run_cmd(probes[i], out, sizeof out, 2000);
        if (strstr(out, "unix:")) return 1;
        if (strstr(out, "not found") || strstr(out, "command not found")) continue;
        saw_tool = 1;
        if (detail && cap) {
            // One line only: these tools print multi-line errors and the UI has no room.
            char *nl = strchr(out, '\n');
            if (nl) *nl = 0;
            snprintf(detail, cap, "%s", out[0] ? out : "the accessibility bus did not answer");
        }
    }
    if (!saw_tool && detail && cap) {
        snprintf(detail, cap, "no D-Bus client tool available (install libglib2.0-bin for gdbus, or dbus for dbus-send)");
    }
    return 0;
}

static int session_locked(void) {
    char out[512];
    int st = run_cmd("gdbus call --system --dest org.freedesktop.login1 /org/freedesktop/login1/session/auto "
                     "--method org.freedesktop.DBus.Properties.Get org.freedesktop.login1.Session LockedHint 2>/dev/null",
                     out, sizeof out, 900);
    if (st == 0 && strstr(out, "true")) return 1;
    return 0;
}

// The X screen-saver extension gives an exact idle clock and needs no D-Bus round trip,
// but linking libXss would add a build dependency (libxss-dev) that a working checkout
// does not have. Load it at runtime instead: libXss.so.1 ships with any X11 desktop, and
// when it is missing we simply fall through to the D-Bus sources.
typedef struct {
    Window window;
    int state;
    int kind;
    unsigned long til_or_since;
    unsigned long idle;
    unsigned long eventMask;
} OuScreenSaverInfo;

static long x11_idle_ms(void) {
    if (!dpy) return -1;
    static int tried = 0;
    static int (*fn_ext)(Display *, int *, int *) = NULL;
    static OuScreenSaverInfo *(*fn_alloc)(void) = NULL;
    static int (*fn_query)(Display *, Drawable, OuScreenSaverInfo *) = NULL;
    if (!tried) {
        tried = 1;
        void *lib = dlopen("libXss.so.1", RTLD_NOW);
        if (lib) {
            fn_ext = (int (*)(Display *, int *, int *))dlsym(lib, "XScreenSaverQueryExtension");
            fn_alloc = (OuScreenSaverInfo * (*)(void)) dlsym(lib, "XScreenSaverAllocInfo");
            fn_query = (int (*)(Display *, Drawable, OuScreenSaverInfo *))dlsym(lib, "XScreenSaverQueryInfo");
        }
    }
    if (!fn_ext || !fn_alloc || !fn_query) return -1;
    int ev = 0, er = 0;
    if (!fn_ext(dpy, &ev, &er)) return -1;
    OuScreenSaverInfo *info = fn_alloc();
    if (!info) return -1;
    long idle = -1;
    if (fn_query(dpy, DefaultRootWindow(dpy), info)) idle = (long)info->idle;
    free(info);
    return idle;
}

// Milliseconds since the last input, from whichever source this session actually has.
// Returned value is -1 when nothing answers; the caller must treat that as unknown
// rather than as "just now", which is what a missing value looks like if it is coerced.
static long parse_uint_ms(const char *out) {
    const char *p = strstr(out, "uint64");
    if (!p) p = strstr(out, "uint32");
    if (!p) return -1;
    p += 6;
    while (*p == ' ') p++;
    if (!isdigit((unsigned char)*p)) return -1;
    return strtol(p, NULL, 10);
}

static const char *idle_source = "none";
static int idle_seconds(double *mouse, double *keys) {
    *mouse = *keys = -1;
    idle_source = "none";

    // Exact and no subprocess. It reports any input, so mouse and keyboard share the
    // clock - which is what hands-off needs anyway.
    long x = x11_idle_ms();
    if (x >= 0) {
        *mouse = *keys = x / 1000.0;
        idle_source = "x11";
        return 0;
    }

    // Wayland: GNOME's idle monitor is the reliable one, then the two screensaver
    // interfaces (both report milliseconds).
    static const struct { const char *cmd; const char *name; } probes[] = {
        {"gdbus call --session --dest org.gnome.Mutter.IdleMonitor --object-path /org/gnome/Mutter/IdleMonitor/Core "
         "--method org.gnome.Mutter.IdleMonitor.GetIdletime 2>/dev/null", "mutter"},
        {"gdbus call --session --dest org.gnome.ScreenSaver --object-path /org/gnome/ScreenSaver "
         "--method org.gnome.ScreenSaver.GetSessionIdleTime 2>/dev/null", "gnome-screensaver"},
        {"gdbus call --session --dest org.freedesktop.ScreenSaver --object-path /org/freedesktop/ScreenSaver "
         "--method org.freedesktop.ScreenSaver.GetSessionIdleTime 2>/dev/null", "freedesktop-screensaver"},
    };
    char out[512];
    for (size_t i = 0; i < sizeof probes / sizeof probes[0]; i++) {
        out[0] = 0;
        if (run_cmd(probes[i].cmd, out, sizeof out, 900) != 0) continue;
        long ms = parse_uint_ms(out);
        if (ms < 0) continue;
        *mouse = *keys = ms / 1000.0;
        idle_source = probes[i].name;
        return 0;
    }
    return -1;
}

// ---------------------------------------------------------------- backend selection

typedef enum { B_AUTO, B_X11, B_UINPUT, B_NONE } Backend;
static Backend forced = B_AUTO;

static Backend pick_backend(void) {
    if (forced == B_X11 && dpy) return B_X11;
    if (forced == B_UINPUT) return uinput_writable() ? B_UINPUT : B_NONE;
    if (forced == B_X11) return dpy ? B_X11 : B_NONE;
    // auto: on Wayland only uinput can reach every client, so prefer it there. On X11
    // XTest is exact, cheap and needs no privileges, so prefer it unless it is missing.
    int wl = is_wayland_session();
    if (wl) {
        if (uinput_writable()) return B_UINPUT;
        if (dpy) return B_X11; // XWayland: drives X11 clients only
        return B_NONE;
    }
    if (dpy) return B_X11;
    if (uinput_writable()) return B_UINPUT;
    return B_NONE;
}

// ---------------------------------------------------------------- main loop

static void reply_ok(const char *id, const char *json) { printf("{\"id\":%s,\"ok\":true%s}\n", id ? id : "null", json && *json ? json : ""); fflush(stdout); }
static void reply_err(const char *id, const char *msg) {
    char esc[1024];
    json_escape(msg, esc, sizeof esc);
    printf("{\"id\":%s,\"ok\":false,\"error\":\"%s\"}\n", id ? id : "null", esc);
    fflush(stdout);
}

int main(int argc, char **argv) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    for (int i = 1; i < argc; i++) {
        if (!strncmp(argv[i], "--backend=", 10)) {
            const char *b = argv[i] + 10;
            if (!strcmp(b, "x11")) forced = B_X11;
            else if (!strcmp(b, "uinput")) forced = B_UINPUT;
            else forced = B_AUTO;
        }
    }
    xopen(); // connect once if a display exists

    char *line = NULL;
    size_t cap = 0;
    ssize_t len;
    while ((len = getline(&line, &cap, stdin)) > 0) {
        char id[32] = "null";
        if (len > 0 && line[len - 1] == '\n') line[--len] = 0;
        char tmp[32];
        j_get_raw(line, "id", tmp, sizeof tmp);
        if (tmp[0]) snprintf(id, sizeof id, "%s", tmp);

        char op[32] = "";
        j_get_str(line, "op", op, sizeof op);
        if (!op[0]) { reply_err(id, "Missing op."); continue; }

        if (!strcmp(op, "status")) {
            int uinput = uinput_writable();
            char axdetail[256] = "";
            int ax = atspi_present(axdetail, sizeof axdetail);
            int wl = is_wayland_session();
            int x_ok = dpy != NULL;
            Backend b = pick_backend();
            const char *bn = b == B_X11 ? "x11" : b == B_UINPUT ? "uinput" : "none";
            char axesc[520];
            json_escape(axdetail, axesc, sizeof axesc);
            char extra[1024];
            snprintf(extra, sizeof extra,
                     ",\"accessibility\":%s,\"accessibilityDetail\":\"%s\","
                     "\"screenRecording\":%s,\"automation\":false,"
                     "\"session\":\"%s\",\"backend\":\"%s\",\"x11\":%s,\"uinput\":%s,"
                     "\"capabilities\":{\"windowList\":%s,\"focus\":%s,\"idle\":true,\"restoreCursor\":%s,\"unicodeType\":%s}",
                     ax == 1 ? "true" : "false", axesc,
                     (x_ok || wl) ? "true" : "false",
                     wl ? "wayland" : (x_ok ? "x11" : "none"),
                     bn, x_ok ? "true" : "false", uinput ? "true" : "false",
                     (b == B_X11) ? "true" : "false",
                     (b == B_X11) ? "true" : "false",
                     (b == B_X11) ? "true" : "false",
                     (b == B_X11) ? "true" : "false");
            reply_ok(id, extra);
            continue;
        }

        if (!strcmp(op, "cursor")) {
            int x = 0, y = 0;
            x_pointer(&x, &y);
            char extra[128];
            snprintf(extra, sizeof extra, ",\"x\":%d,\"y\":%d", x, y);
            reply_ok(id, extra);
            continue;
        }

        if (!strcmp(op, "session")) {
            char extra[64];
            snprintf(extra, sizeof extra, ",\"locked\":%s,\"onConsole\":true", session_locked() ? "true" : "false");
            reply_ok(id, extra);
            continue;
        }

        if (!strcmp(op, "activity")) {
            double m = 0, k = 0;
            idle_seconds(&m, &k);
            char extra[128];
            if (m < 0) snprintf(extra, sizeof extra, ",\"mouse\":null,\"keys\":null,\"supported\":false,\"idleSource\":\"none\"");
            else snprintf(extra, sizeof extra, ",\"mouse\":%.1f,\"keys\":%.1f,\"supported\":true,\"idleSource\":\"%s\"", m, k, idle_source);
            reply_ok(id, extra);
            continue;
        }

        if (!strcmp(op, "automation")) {
            // Apple Events do not exist here; report "not applicable" so the app hides the row.
            reply_ok(id, ",\"automation\":null,\"code\":-600");
            continue;
        }

        if (!strcmp(op, "frontmost")) {
            char app[128], title[256];
            if (x_frontmost(app, sizeof app, title, sizeof title) == 0) {
                char aesc[300], tesc[700];
                json_escape(app, aesc, sizeof aesc);
                json_escape(title, tesc, sizeof tesc);
                char extra[1200];
                snprintf(extra, sizeof extra, ",\"app\":\"%s\",\"bundleId\":\"%s\",\"title\":\"%s\"", aesc, aesc, tesc);
                reply_ok(id, extra);
            } else {
                reply_ok(id, ",\"app\":\"\"");
            }
            continue;
        }

        if (!strcmp(op, "windows")) {
            if (is_wayland_session() && !dpy) { reply_err(id, "No window list on a Wayland session. Use the desktop_ tools, which read the accessibility tree instead."); continue; }
            Win *wins = calloc(2048, sizeof(Win));
            int n = x_list_windows(wins, 2048);
            if (n == 0 && is_wayland_session()) {
                free(wins);
                reply_err(id, "No window list on this session. Use the desktop_ tools, which read the accessibility tree instead.");
                continue;
            }
            printf("{\"id\":%s,\"ok\":true,\"windows\":[", id);
            for (int i = 0; i < n; i++) {
                char aesc[300], tesc[600];
                json_escape(wins[i].app, aesc, sizeof aesc);
                json_escape(wins[i].title, tesc, sizeof tesc);
                printf("%s{\"app\":\"%s\",\"title\":\"%s\",\"pid\":%ld,\"x\":%d,\"y\":%d,\"width\":%d,\"height\":%d}",
                       i ? "," : "", aesc, tesc, wins[i].pid, wins[i].x, wins[i].y, wins[i].w_, wins[i].h_);
            }
            printf("]}\n");
            fflush(stdout);
            free(wins);
            continue;
        }

        // ---- input ops. Everything below this line acts on the real desktop.
        Backend b = pick_backend();
        if (b == B_NONE) {
            reply_err(id, "No way to send input: no X display and /dev/uinput is not writable. Log in to a desktop session, or add a udev rule giving your user the input group.");
            continue;
        }
        if (b == B_UINPUT && open_uinput() < 0) {
            reply_err(id, "Could not create the virtual input device. Check that /dev/uinput is writable, then try again.");
            continue;
        }

        double x = j_get_num(line, "x", 0, NULL);
        double y = j_get_num(line, "y", 0, NULL);
        double sx = j_get_num(line, "sw", 0, NULL);
        double sy = j_get_num(line, "sh", 0, NULL);
        int restore = j_get_bool(line, "restore", 0);
        char err[512] = "";
        int rc = 0;

        if (!strcmp(op, "move")) {
            if (b == B_X11) x_glide(x, y); else ui_move(ui_pointer, x, y, sx, sy);
        } else if (!strcmp(op, "click")) {
            int clicks = (int)j_get_num(line, "clicks", 1, NULL);
            int button = 1;
            char bname[16] = "left";
            j_get_str(line, "button", bname, sizeof bname);
            if (!strcmp(bname, "right")) button = 3;
            else if (!strcmp(bname, "middle") || !strcmp(bname, "center")) button = 2;
            // Modifiers held during the click, e.g. shift-click to extend a selection.
            char mods[8][32];
            int nm = j_get_str_array(line, "modifiers", mods, 8);
            Display *d = b == B_X11 ? xopen() : NULL;
            KeyCode held[8]; int nh = 0;
            if (d) {
                for (int i = 0; i < nm && nh < 8; i++) {
                    unsigned m = (unsigned)parser_modifier(mods[i]);
                    KeyCode kc = 0;
                    if (m & ShiftMask) kc = XKeysymToKeycode(d, XK_Shift_L);
                    else if (m & ControlMask) kc = XKeysymToKeycode(d, XK_Control_L);
                    else if (m & Mod1Mask) kc = XKeysymToKeycode(d, XK_Alt_L);
                    else if (m & Mod4Mask) kc = XKeysymToKeycode(d, XK_Super_L);
                    if (kc) { XTestFakeKeyEvent(d, kc, True, CurrentTime); held[nh++] = kc; }
                }
                XFlush(d);
                x_click(x, y, button, clicks, restore);
                for (int i = nh - 1; i >= 0; i--) XTestFakeKeyEvent(d, held[i], False, CurrentTime);
                XFlush(d);
            } else {
                ui_click(ui_pointer, x, y, sx, sy, button, clicks);
            }
        } else if (!strcmp(op, "drag")) {
            double fx = j_get_num(line, "fromX", 0, NULL), fy = j_get_num(line, "fromY", 0, NULL);
            double tx = j_get_num(line, "toX", 0, NULL), ty = j_get_num(line, "toY", 0, NULL);
            if (b == B_X11) x_drag(fx, fy, tx, ty, restore); else ui_drag(ui_pointer, fx, fy, tx, ty, sx, sy);
        } else if (!strcmp(op, "scroll")) {
            int dx = (int)j_get_num(line, "dx", 0, NULL);
            int dy = (int)j_get_num(line, "dy", 0, NULL);
            int has_pos = j_find_key(line, "x") != NULL;
            if (b == B_X11) {
                int hx = 0, hy = 0;
                if (has_pos) { if (restore) { x_pointer(&hx, &hy); x_move(x, y); } else x_glide(x, y); }
                x_scroll(dx, dy);
                if (has_pos && restore) {
                    Display *d = xopen();
                    if (d) { XWarpPointer(d, None, DefaultRootWindow(d), 0, 0, 0, 0, hx, hy); XFlush(d); }
                }
            } else {
                if (has_pos) ui_move(ui_pointer, x, y, sx, sy);
                ui_scroll(ui_pointer, dx, dy);
            }
        } else if (!strcmp(op, "type")) {
            char *text = malloc(1 << 20);
            j_get_str(line, "text", text, 1 << 20);
            if (b == B_X11) rc = x_type_text(text, err, sizeof err);
            else rc = ui_type_text(text, err, sizeof err);
            free(text);
        } else if (!strcmp(op, "keys")) {
            char seq[1024];
            j_get_str(line, "keys", seq, sizeof seq);
            char *save = NULL;
            for (char *tok = strtok_r(seq, " ,", &save); tok; tok = strtok_r(NULL, " ,", &save)) {
                if (!*tok) continue;
                if (b == B_X11) {
                    if (x_press_combo(tok, err, sizeof err) < 0) { rc = -1; break; }
                } else {
                    // uinput: translate the same combo into kernel keycodes.
                    char buf[256];
                    snprintf(buf, sizeof buf, "%s", tok);
                    char *parts[16]; int n = 0;
                    for (char *p = strtok(buf, "+"); p && n < 16; p = strtok(NULL, "+")) parts[n++] = p;
                    int mods = 0, kcs[4], nk = 0;
                    static const struct { const char *n; int mod; int code; } M[] = {
                        {"shift", 1, KEY_LEFTSHIFT}, {"ctrl", 2, KEY_LEFTCTRL}, {"control", 2, KEY_LEFTCTRL},
                        {"alt", 4, KEY_LEFTALT}, {"option", 4, KEY_LEFTALT}, {"opt", 4, KEY_LEFTALT},
                        {"cmd", 8, KEY_LEFTMETA}, {"command", 8, KEY_LEFTMETA}, {"super", 8, KEY_LEFTMETA},
                        {"meta", 8, KEY_LEFTMETA}, {"win", 8, KEY_LEFTMETA}, {NULL, 0, 0},
                    };
                    int held[8], nh = 0;
                    for (int i = 0; i < n; i++) {
                        int is_mod = 0;
                        if (i + 1 < n) for (int k = 0; M[k].n; k++) if (!strcasecmp(parts[i], M[k].n)) { held[nh++] = M[k].code; mods |= M[k].mod; is_mod = 1; break; }
                        if (is_mod) continue;
                        // Reuse the ASCII table for single characters, then named keys.
                        int shift = 0, code = 0;
                        if (strlen(parts[i]) == 1) code = ui_char_key((unsigned char)parts[i][0], &shift);
                        else if (!strcasecmp(parts[i], "return") || !strcasecmp(parts[i], "enter")) code = KEY_ENTER;
                        else if (!strcasecmp(parts[i], "tab")) code = KEY_TAB;
                        else if (!strcasecmp(parts[i], "space")) code = KEY_SPACE;
                        else if (!strcasecmp(parts[i], "esc") || !strcasecmp(parts[i], "escape")) code = KEY_ESC;
                        else if (!strcasecmp(parts[i], "backspace")) code = KEY_BACKSPACE;
                        else if (!strcasecmp(parts[i], "delete") || !strcasecmp(parts[i], "del")) code = KEY_DELETE;
                        else if (!strcasecmp(parts[i], "up")) code = KEY_UP;
                        else if (!strcasecmp(parts[i], "down")) code = KEY_DOWN;
                        else if (!strcasecmp(parts[i], "left")) code = KEY_LEFT;
                        else if (!strcasecmp(parts[i], "right")) code = KEY_RIGHT;
                        else if (!strcasecmp(parts[i], "home")) code = KEY_HOME;
                        else if (!strcasecmp(parts[i], "end")) code = KEY_END;
                        else if (!strcasecmp(parts[i], "pageup") || !strcasecmp(parts[i], "pgup")) code = KEY_PAGEUP;
                        else if (!strcasecmp(parts[i], "pagedown") || !strcasecmp(parts[i], "pgdn")) code = KEY_PAGEDOWN;
                        else if (parts[i][0] == 'f' && isdigit((unsigned char)parts[i][1])) code = KEY_F1 + atoi(parts[i] + 1) - 1;
                        else { snprintf(err, sizeof err, "Unknown key \"%s\".", parts[i]); rc = -1; break; }
                        if (shift) held[nh++] = KEY_LEFTSHIFT;
                        kcs[nk++] = code;
                        mods |= shift;
                    }
                    if (rc < 0) break;
                    for (int i = 0; i < nh; i++) { ui_key(ui_keyboard, held[i], 1); sleep_ms(4); }
                    for (int i = 0; i < nk; i++) { ui_key(ui_keyboard, kcs[i], 1); ui_key(ui_keyboard, kcs[i], 0); sleep_ms(10); }
                    for (int i = nh - 1; i >= 0; i--) { ui_key(ui_keyboard, held[i], 0); sleep_ms(4); }
                }
            }
        } else {
            snprintf(err, sizeof err, "Unknown op \"%s\".", op);
            rc = -1;
        }

        if (rc < 0) reply_err(id, err[0] ? err : "Input failed.");
        else {
            char extra[64];
            snprintf(extra, sizeof extra, ",\"backend\":\"%s\"", b == B_X11 ? "x11" : "uinput");
            reply_ok(id, extra);
        }
    }
    free(line);
    if (dpy) XCloseDisplay(dpy);
    if (ui_pointer >= 0) { ioctl(ui_pointer, UI_DEV_DESTROY); close(ui_pointer); }
    if (ui_keyboard >= 0) { ioctl(ui_keyboard, UI_DEV_DESTROY); close(ui_keyboard); }
    return 0;
}
