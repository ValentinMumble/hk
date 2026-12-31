#!/usr/bin/env bash
# hk/pi: turns a Raspberry Pi with a fresh Raspberry Pi OS Lite (Debian 13, "trixie") into HK's player. Spotify Connect,
# AirPlay, HK's agent, and HK on the touchscreen. Safe to re-run: it leaves what is already there.
#
#   pi/install.sh [user@host]        default: volumio@volumio.local
#
# Made for a Pi 3 with a HiFiBerry DAC+ and an 800x480 DSI touchscreen, and a user called "volumio". It refuses a Pi that
# runs Volumio, which screen/install-pi.sh is for.
#
# What it does, from this Mac:
#   1. checks that the Pi is one it can install
#   2. copies pi/ and the services of screen/, then runs pi/setup.sh there (asks the Pi's sudo password)
#   3. installs the agent (agent/deploy/install-pi.sh, asks it again)
#   4. restarts the Pi, which finds its screen and DAC, and checks it (pi/check.sh)
#
# Not there yet: who has the speakers when several play, the volume, the CD player's sound. Until then the volume is the
# HK_VOLUME of /etc/default/hk on the Pi, set at each start.
set -euo pipefail

HOST="${1:-volumio@volumio.local}"
PI_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$PI_DIR")"
REMOTE_DIR='hk-setup'

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

say "1/4 Checking $HOST"
[ -f "$ROOT_DIR/agent/.env" ] || { echo "Missing $ROOT_DIR/agent/.env (copy .env.dist and fill it)"; exit 1; }
ssh "$HOST" bash -s < "$PI_DIR/can-install.sh"

say "2/4 The system, the sound and the screen (the Pi's sudo password)"
ssh "$HOST" "rm -rf ~/$REMOTE_DIR && mkdir -p ~/$REMOTE_DIR"
scp -q -r "$PI_DIR" "$ROOT_DIR/screen/meter" "$ROOT_DIR/screen/hear" "$HOST:$REMOTE_DIR/"
ssh -t "$HOST" "sudo bash ~/$REMOTE_DIR/pi/setup.sh"
ssh "$HOST" "rm -rf ~/$REMOTE_DIR"

say "3/4 The agent (the password again)"
"$ROOT_DIR/agent/deploy/install-pi.sh" "$HOST"

say "4/4 Restarting the Pi"
ssh "$HOST" 'sudo -n systemctl reboot' || true
sleep 20
for _ in $(seq 40); do
  if ssh -o ConnectTimeout=5 -o BatchMode=yes "$HOST" true 2>/dev/null; then
    "$PI_DIR/check.sh" "$HOST"
    exit
  fi
  sleep 5
done
echo "The Pi does not answer yet. Once it does: $PI_DIR/check.sh $HOST"
exit 1
