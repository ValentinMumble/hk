#!/usr/bin/env bash
# Put HK on the touchscreen of a Volumio Pi (Touch Display plugin, 800x480), with the real levels of the sound the Pi
# plays on its L and R bars. Safe to re-run: each step leaves what is already there. Needs the agent installed first
# (agent/deploy/install-pi.sh): the screen takes the agent's URL and key from ~/hk-agent/.env.
#
#   screen/install-pi.sh [user@host]        default: volumio@volumio.local
#
# What it does, from this Mac, in one sudo session on the Pi (one password prompt):
#   1. copies meter/ to ~/hk-screen: tap.py, which ALSA feeds a copy of the sound, and meter.py, the hk-meter service
#      that serves the levels at http://127.0.0.1:8097/levels and keeps the screen on while a song plays
#   2. installs the hk_meter Volumio plugin, which adds tap.py's stage to Volumio's sound chain
#   3. installs hk-hear (~/hk-screen/hear.py), which names the song an EP/BC-1 CD player plays over USB, or a USB
#      microphone hears while nothing plays, through Shazam (hk.vumble.dev/api/heard), and hk-cds, which gets the track
#      lists of your CDs from Discogs once a day, if ~/hk-agent/.env has a DISCOGS_TOKEN
#   4. installs the hk_cd Volumio plugin, which plays that CD player's sound on Volumio's output, with its volume
#   5. points the kiosk (/opt/volumiokiosk.sh) at hk.vumble.dev/?screen instead of Volumio's page
#
# Undo: sudo systemctl disable --now hk-meter hk-hear hk-cds.timer, delete /data/plugins/audio_interface/hk_meter,
# /data/plugins/music_service/hk_cd and their entries in /data/configuration/plugins.json, put /opt/volumiokiosk.sh.before-hk back, then restart Volumio.
set -euo pipefail

HOST="${1:-volumio@volumio.local}"
SCREEN_DIR="$(cd "$(dirname "$0")" && pwd)"
REMOTE_DIR='hk-screen-setup'

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

say "1/2 Copying to $HOST"
ssh "$HOST" "rm -rf ~/$REMOTE_DIR && mkdir -p ~/$REMOTE_DIR"
scp -q -r "$SCREEN_DIR/meter" "$SCREEN_DIR/hear" "$SCREEN_DIR/plugin" "$SCREEN_DIR/cd" \
  "$SCREEN_DIR/setup-on-pi.sh" "$HOST:$REMOTE_DIR/"

say "2/2 Installing (the Pi's sudo password)"
ssh -t "$HOST" "sudo bash ~/$REMOTE_DIR/setup-on-pi.sh; rm -rf ~/$REMOTE_DIR"

say "Done: the screen shows HK in a few seconds"
