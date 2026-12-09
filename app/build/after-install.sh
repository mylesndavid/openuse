#!/bin/bash
# Chromium's setuid sandbox helper does not keep its mode through packaging, and without it
# the app aborts at launch with:
#   FATAL:setuid_sandbox_host.cc The SUID sandbox helper binary was found, but is not
#   configured correctly ... owned by root and has mode 4755
# Restore it on install and on upgrade. Doing this is what lets the app run with the sandbox
# on: the alternative, --no-sandbox, is the weakest configuration available, and this app is
# built to be driven by agents.
set -e
for HELPER in /opt/openuse/chrome-sandbox "/opt/Open Use/chrome-sandbox"; do
  [ -f "$HELPER" ] || continue
  chown root:root "$HELPER" || true
  chmod 4755 "$HELPER" || true
done
exit 0
