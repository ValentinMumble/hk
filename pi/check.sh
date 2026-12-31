#!/usr/bin/env bash
# How hk/pi is doing, read over SSH: changes nothing.
#
#   pi/check.sh [user@host]        default: volumio@volumio.local
set -euo pipefail

ssh "${1:-volumio@volumio.local}" bash -s <<'PI'
export PATH="$PATH:/usr/sbin:/sbin"
echo "$(. /etc/os-release && echo "$PRETTY_NAME"), kernel $(uname -r), started $(uptime -s)"
for unit in hk-boot go-librespot-daemon shairport-sync hk-agent hk-meter hk-hear hk-cds.timer hk-kiosk tailscaled; do
  printf '%-22s %s\n' "$unit" "$(systemctl is-active "$unit" || true)"
done
printf 'Screen                 %s\n' "$(cat /sys/class/drm/card*-DSI-*/status 2>/dev/null || echo 'not found')"
printf 'Touch                  %s\n' "$(grep -qi ft5 /proc/bus/input/devices && echo found || echo 'not found')"
printf 'DAC                    %s\n' "$(amixer -c sndrpihifiberry -M sget Digital 2>/dev/null | sed -n 's/.*Front Left:.*\[\([0-9]*%\)\].*/volume \1/p' | grep . || echo 'not found')"
printf 'Browser                %s\n' "$(chromium --version 2>/dev/null | cut -d' ' -f1,2 || true)"
printf 'Free memory            %s MB of %s, %s MB swapped\n' $(free -m | awk '/^Mem/{free=$7; all=$2} /^Swap/{print free, all, $3}')
printf 'Processor              %s, load %s, %s C\n' "$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null)" \
  "$(cut -d' ' -f1 /proc/loadavg)" "$(($(cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo 0) / 1000))"
systemctl --failed --no-legend --plain | awk '{print "FAILED                 " $1}'
PI
