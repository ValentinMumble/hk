#!/bin/bash
# Run by hk-boot at each start, before anything can play. A DAC comes up at full volume: the players only start once this
# has turned it down.
set -euo pipefail

# As fast as it can, always: the screen's animations need it
for governor in /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor; do
  [ ! -w "$governor" ] || echo performance >"$governor"
done

CARD=sndrpihifiberry
for _ in $(seq 40); do
  [ -e "/proc/asound/$CARD" ] && break
  sleep 0.5
done
# The system gives a new card the volume of last time, or its own: after that, not before
udevadm settle --timeout=10 || true
# -M: the scale made for the ear, the one HK's numbers are in
amixer -q -c "$CARD" -M sset Digital "${HK_VOLUME:?}%" unmute
amixer -q -c "$CARD" sset Analogue 100%
amixer -q -c "$CARD" sset 'Analogue Playback Boost' 0%
