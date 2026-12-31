#!/bin/bash
# The root part of pi/install.sh, run on the Pi with sudo from the folder it copied there. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")"
bash ./can-install.sh

OWNER=volumio
LIB=/usr/local/lib/hk
SCREEN_DIR="/home/$OWNER/hk-screen"
SPOTIFY_DIR=/data/go-librespot
SPOTIFY_VERSION=0.10.8
BOOT="${BOOT_CONFIG:-/boot/firmware/config.txt}"

say() { printf '\n%s\n' "$*"; }
put() { install -D -m "$1" "$2" "$3"; }

say 'Packages (a few minutes)'
export DEBIAN_FRONTEND=noninteractive APT_LISTCHANGES_FRONTEND=none
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  alsa-utils avahi-daemon ca-certificates curl iptables jq rsync \
  python3 python3-audioop-lts shairport-sync unattended-upgrades \
  chromium openbox x11-xserver-utils xinit xserver-xorg-core xserver-xorg-input-libinput xserver-xorg-legacy \
  fonts-dejavu-core fonts-noto-cjk fonts-thai-tlwg

say 'The system'
# Only a password opens the rest: the agent, which the internet can reach, runs as this user
put 440 system/sudoers /etc/sudoers.d/hk.new
visudo -cqf /etc/sudoers.d/hk.new
mv /etc/sudoers.d/hk.new /etc/sudoers.d/hk
if [[ "$(passwd -S "$OWNER")" == "$OWNER P "* && " $(id -nG "$OWNER") " == *' sudo '* ]]; then
  rm -f /etc/sudoers.d/010_pi-nopasswd /etc/sudoers.d/90-cloud-init-users
else
  echo "$OWNER has no password or is not in the sudo group: sudo is left as it was"
fi
put 644 system/journald.conf /etc/systemd/journald.conf.d/hk.conf
put 644 system/wifi.conf /etc/NetworkManager/conf.d/hk.conf
put 644 system/upgrades /etc/apt/apt.conf.d/52hk
put 644 system/sysctl.conf /etc/sysctl.d/99-tailscale.conf
# HK's own settings: kept as they are once there
[ -f /etc/default/hk ] || put 644 system/hk.default /etc/default/hk

say 'The screen and the DAC, found at the next start'
[ -f "$BOOT.before-hk" ] || cp "$BOOT" "$BOOT.before-hk"
# The screen passes for Raspberry Pi's own 7" one, whose driver would then be taken. The jack's sound is not used.
sed -i -E 's/^display_auto_detect=1/display_auto_detect=0/; s/^dtparam=audio=on/#&/; /^# HK start$/,/^# HK end$/d' "$BOOT"
cat system/boot-config >>"$BOOT"

say 'The sound'
put 755 sound/boot.sh "$LIB/boot.sh"
# Not in the home folder, which is closed to the other users: AirPlay's player runs it too
put 755 ../meter/tap.py "$LIB/tap.py"
put 644 sound/asound.conf /etc/asound.conf
put 644 sound/hk-boot.service /etc/systemd/system/hk-boot.service

case "$(dpkg --print-architecture)" in
  armhf) build=armv6_rpi sum=78b5ce590013c8823390bd00b8cc3bafd1346fc672768a95e04afdcfdc4c1b66 ;;
  arm64) build=arm64 sum=eb479598e2fc42654c10541621bb4762d20f3af751d9fe528836b63faa0a6444 ;;
esac
if [ "$(cat "$LIB/go-librespot.version" 2>/dev/null)" != "$SPOTIFY_VERSION" ]; then
  work="$(mktemp -d)"
  curl -fsSL -o "$work/player.tar.gz" \
    "https://github.com/devgianlu/go-librespot/releases/download/v$SPOTIFY_VERSION/go-librespot_linux_$build.tar.gz"
  echo "$sum  $work/player.tar.gz" | sha256sum -c --quiet -
  tar -xzf "$work/player.tar.gz" -C "$work" go-librespot
  put 755 "$work/go-librespot" /usr/local/bin/go-librespot
  echo "$SPOTIFY_VERSION" >"$LIB/go-librespot.version"
  rm -r "$work"
fi
install -d -o "$OWNER" -g "$OWNER" -m 700 "$SPOTIFY_DIR"
# The login brought from another card, if any: it was unpacked in the home folder
if [ -f "/home/$OWNER/go-librespot/state.json" ] && [ ! -f "$SPOTIFY_DIR/state.json" ]; then
  install -o "$OWNER" -g "$OWNER" -m 600 "/home/$OWNER/go-librespot/state.json" "$SPOTIFY_DIR/state.json"
fi
install -o "$OWNER" -g "$OWNER" -m 600 sound/go-librespot.yml "$SPOTIFY_DIR/config.yml"
put 644 sound/go-librespot-daemon.service /etc/systemd/system/go-librespot-daemon.service
put 644 sound/shairport-sync.conf /etc/shairport-sync.conf
put 644 sound/after-hk-boot.conf /etc/systemd/system/shairport-sync.service.d/hk.conf

say "The levels, and the names of the CD's songs"
install -d -o "$OWNER" -g "$OWNER" "$SCREEN_DIR"
install -o "$OWNER" -g "$OWNER" -m 755 ../meter/meter.py ../hear/hear.py ../hear/fetch_cds.py "$SCREEN_DIR/"
install -o "$OWNER" -g "$OWNER" -m 644 ../hear/cds.py ../hear/cd.conf "$SCREEN_DIR/"
put 644 ../meter/99-hk-usb-power.rules /etc/udev/rules.d/99-hk-usb-power.rules
for unit in ../meter/hk-meter.service ../hear/hk-hear.service ../hear/hk-cds.service ../hear/hk-cds.timer; do
  put 644 "$unit" "/etc/systemd/system/$(basename "$unit")"
done

say 'HK on the screen'
put 755 kiosk/kiosk.sh "$LIB/kiosk.sh"
put 644 kiosk/hk-kiosk.service /etc/systemd/system/hk-kiosk.service
put 644 kiosk/chromium-policy.json /etc/chromium/policies/managed/hk.json
put 644 kiosk/xorg.conf /etc/X11/xorg.conf.d/99-hk.conf
printf 'allowed_users=anybody\nneeds_root_rights=yes\n' >/etc/X11/Xwrapper.config

# Started by the restart that follows, once the screen and the DAC are there
systemctl daemon-reload
systemctl enable --quiet hk-boot go-librespot-daemon shairport-sync hk-meter hk-hear hk-cds.timer hk-kiosk
echo 'Ready for the restart'
