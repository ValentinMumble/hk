#!/usr/bin/env bash
# Runs ON the Pi, changes nothing: says whether hk/pi can go on it. Used by install.sh, and again by setup.sh as root.
set -euo pipefail

refuse() { echo "Not installing: $*" >&2; exit 1; }

[ ! -d /volumio ] || refuse "this Pi runs Volumio. Put in the card with Raspberry Pi OS Lite first."
# shellcheck source=/dev/null
. /etc/os-release
[ "${VERSION_CODENAME:-}" = trixie ] || refuse "this is ${PRETTY_NAME:-an unknown system}, hk/pi needs Debian 13 (trixie)."
case "$(dpkg --print-architecture)" in
  armhf | arm64) ;;
  *) refuse "hk/pi is for a Raspberry Pi, not $(dpkg --print-architecture)." ;;
esac
id volumio >/dev/null 2>&1 || refuse 'there is no user "volumio": hk/pi still counts on that name.'
echo "$PRETTY_NAME, $(dpkg --print-architecture): fine"
