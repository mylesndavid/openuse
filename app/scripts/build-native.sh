#!/usr/bin/env bash
# Build the platform input helper into build/ou-input.
#
# macOS: a small Swift binary over CGEvent/AX.
# Linux: a C binary over XTest and /dev/uinput (see native/ou-input-linux.c).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build

case "$(uname -s)" in
  Darwin)
    command -v swiftc >/dev/null || { echo "build-native: swiftc not found (install Xcode command line tools)" >&2; exit 1; }
    swiftc -O native/ou-input.swift -o build/ou-input
    ;;
  Linux)
    if ! [ -f /usr/include/X11/Xlib.h ] || ! [ -f /usr/include/X11/extensions/XTest.h ]; then
      echo "build-native: X11 development headers are missing. Install them with:" >&2
      echo "  sudo apt install build-essential libx11-dev libxtst-dev   # Debian/Ubuntu" >&2
      echo "  sudo dnf install gcc libX11-devel libXtst-devel           # Fedora" >&2
      exit 1
    fi
    cc -O2 -Wall -Wno-unused-parameter -Wno-format-truncation -o build/ou-input native/ou-input-linux.c -lX11 -lXtst -ldl -lm
    ;;
  *)
    echo "build-native: unsupported OS $(uname -s)" >&2
    exit 1
    ;;
esac
echo "build/ou-input ready"
