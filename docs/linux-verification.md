# Linux verification

What has actually been exercised on Linux, where, and what has not. Written to be checked
rather than trusted: every claim below has a command or a log line behind it.

## X11 — Ubuntu 24.04, real hardware (Thinkpad-class AMD laptop, 1920x1080)

Driven end to end by an MCP agent against the packaged app:

- `desktop_*` tools: window list returned real windows with correct titles, and skipped the
  app's own overlay.
- `screenshot` / `test screenshot`: returned the desktop, 1024x576 by default (upstream caps
  the default width at 1024 because many clients downscale; `size: "large"` goes to 1568).
- `move_mouse`: pointer swept the screen; `type_text`: text landed in the focused window.
- `press_keys`: honoured, including the `ctrl+u` that clears the line.
- Hands-off pause and the idle clock work (X screen-saver extension, with Mutter and
  screen-saver D-Bus fallbacks).
- The `.deb` installs, sets `chrome-sandbox` to 4755 via a post-install step, and launches
  with the sandbox **on** from `/opt/openuse`.

## Wayland — Debian 13 VM (4 vCPU, logind seat, `vkms`-less: bochs DRM in QEMU)

The uinput backend, end to end, with a native Wayland client as the consumer.

Devices, as the kernel sees them:

```
N: Name="openuse-pointer"
N: Name="openuse-keyboard"
```

`libinput` — the library behind both mutter and wlroots — accepts and decodes them:

```
-event6  DEVICE_ADDED   openuse-pointer   seat0 default group6  cap:p left scroll-nat
-event7  DEVICE_ADDED   openuse-keyboard  seat0 default group7  cap:kp left scroll-nat
 event7  KEYBOARD_KEY   KEY_A (30) pressed / released
```

`sway` attaches them and the seat gains real capabilities:

```
[wlr] Starting libinput backend
[wlr] libinput successfully initialized
[wlr] Adding openuse-pointer [20309:1]
[wlr] Adding openuse-keyboard [20309:2]
wl_seat capabilities: pointer keyboard
```

A native client (`wev`) receives injected input, coordinates included:

```
wl_keyboard key: 38 (KEY_A) pressed / released
wl_keyboard key: 39 (KEY_S) pressed / released
wl_pointer  enter x,y: 498.47, 287.89     # injected at 400,300 in a 1024x768 screenshot space
wl_pointer  button: 272 (left) pressed / released
```

### One harness trap worth recording

Setting `WLR_BACKENDS` makes wlroots take its "user-specified backends" path, and **libinput
is only added by the autocreate path**. With `WLR_BACKENDS=drm` the compositor starts on a
real DRM device with a real logind seat and still reports `wl_seat capabilities: none`.
Unset it (keep `WLR_DRM_DEVICES`) and the seat works. This cost several hours of chasing
"missing seat" that was never a seat problem.

### Defect found and fixed here

The AT-SPI probe shelled out to `gdbus`, which a minimal Debian does not have, so
`accessibility` read false with the detail `sh: 1: gdbus: not found` — a missing CLI tool
masquerading as denied access. The helper now tries `gdbus`, then `busctl`, then
`dbus-send`, and says so when none exist. Verified on the same VM with `gdbus` absent:
`accessibility: true`, empty detail.

Note that a stock Debian leaves `/dev/uinput` at `crw------- root root`, so the helper
reports `backend: none` until the udev rule in the README is applied. That is expected, and
the UI says which step is missing.

## Not verified

- **GNOME's portal capture on Wayland.** Screenshots on Wayland go through
  `xdg-desktop-portal`; the VM has no desktop portal, so this path is untested. It is the
  one place where a real GNOME Wayland session may still behave differently.
- **Overlay positioning under Wayland.** The ring and labeled cursor are click-through
  windows placed at screen coordinates. Wayland compositors are free to ignore that; the
  expected outcome is that the overlay is skipped, but it has not been observed.
- **Fractional scaling and multi-display.** Only 1.0 scale, single display, was exercised.
- **The full app under a Wayland session.** The VM proved the helper, libinput and a native
  client; the Electron app was not run there because it needs a portal for capture.
