#!/bin/sh
# Download the signatures (clamd cannot start without them), keep them current, run clamd.
# Integration treats an unreachable scanner as "not scanned yet" and retries.
set -eu
until freshclam --stdout; do
  echo "freshclam: signature download failed; retrying in 60 seconds" >&2
  sleep 60
done
freshclam --stdout --daemon
exec clamd --foreground
