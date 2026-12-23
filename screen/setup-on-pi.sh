#!/bin/bash
# The root part of screen/install-pi.sh, run on the Pi with sudo from the folder it copied there.
set -euo pipefail
cd "$(dirname "$0")"

# The meter
install -d -o volumio -g volumio /home/volumio/hk-screen
install -o volumio -g volumio -m 755 meter/meter.py meter/tap.py /home/volumio/hk-screen/
# lets it switch the USB ports' power, to spare the CD player's battery
install -m 644 meter/99-hk-usb-power.rules /etc/udev/rules.d/
udevadm control --reload
udevadm trigger --action=change --subsystem-match=usb --attr-match=idProduct=9514
udevadm settle --timeout=10
install -m 644 meter/hk-meter.service /etc/systemd/system/hk-meter.service
systemctl daemon-reload
systemctl enable hk-meter >/dev/null 2>&1
systemctl restart hk-meter

# The CD player (EP/BC-1) or any USB microphone: names what it hears; it waits for one
install -o volumio -g volumio -m 755 hear/hear.py /home/volumio/hk-screen/
install -o volumio -g volumio -m 644 hear/cds.py /home/volumio/hk-screen/
install -o volumio -g volumio -m 755 hear/fetch_cds.py /home/volumio/hk-screen/
install -o volumio -g volumio -m 644 hear/cd.conf /home/volumio/hk-screen/
install -m 644 hear/hk-hear.service hear/hk-cds.service hear/hk-cds.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable hk-hear hk-cds.timer >/dev/null 2>&1
systemctl restart hk-hear hk-cds.timer
systemctl start --no-block hk-cds

# The plugins (hk_meter for the levels, hk_cd for the CD's sound), and Volumio's list of them, both read when it starts
CHANGED=no
add_plugin() { # folder here, type, name
  local plugin="/data/plugins/$2/$3" settings="/data/configuration/$2/$3" added
  mkdir -p "$plugin" "$settings"
  diff -rq "$1" "$plugin" >/dev/null || CHANGED=yes
  cp -r "$1/." "$plugin/"
  [ -f "$settings/config.json" ] || echo '{}' >"$settings/config.json"
  chown -R volumio:volumio "$plugin" "$settings"
  added=$(list_plugin "$2" "$3")
  [ "$added" = no ] || CHANGED=yes
}
list_plugin() {
  python3 - "$1" "$2" <<'PYTHON'
import json
import sys
plugins_file = '/data/configuration/plugins.json'
with open(plugins_file) as source:
    plugins = json.load(source)
kind, name = sys.argv[1:]
listed = plugins.setdefault(kind, {})
if name in listed:
    print('no')
else:
    listed[name] = {'enabled': {'type': 'boolean', 'value': True}, 'status': {'type': 'string', 'value': 'STARTED'}}
    with open(plugins_file, 'w') as target:
        json.dump(plugins, target, indent=4)
    print('yes')
PYTHON
}
add_plugin plugin audio_interface hk_meter
add_plugin cd music_service hk_cd

# The kiosk: HK's screen page, with the agent's URL and key from its .env
KIOSK=/opt/volumiokiosk.sh
if [ -f "$KIOSK" ]; then
[ -f "$KIOSK.before-hk" ] || cp "$KIOSK" "$KIOSK.before-hk"
python3 - <<'PYTHON'
import re
kiosk_file = '/opt/volumiokiosk.sh'
with open(kiosk_file) as source:
    lines = source.read().split('\n')
# a test page set by hand, and the remote debugging used while testing
lines = [line for line in lines if not re.fullmatch(r'HK_PAGE=http\S*', line) and '--remote-debugging-port' not in line]
text = '\n'.join(lines)
block = '''# HK on the screen (?screen layout); its agent and key come from the agent's own settings
HK_PAGE="${HK_PAGE:-https://hk.vumble.dev}"
HK_ENV=/home/volumio/hk-agent/.env
HK_URL="$HK_PAGE/?screen#agent=$(sed -n "s/^AGENT_URL=//p" $HK_ENV)&token=$(sed -n "s/^AGENT_TOKEN=//p" $HK_ENV)"
'''
if 'HK_URL=' not in text:
    assert text.count('openbox-session &') == 1, 'unknown kiosk script'
    text = text.replace('openbox-session &', block + 'openbox-session &')
text = text.replace('http://localhost:3000', '"$HK_URL"')
assert '"$HK_URL"' in text, 'unknown kiosk script'
with open(kiosk_file, 'w') as target:
    target.write(text)
PYTHON
fi

if [ "$CHANGED" = yes ]; then
  echo 'Restarting Volumio, which loads the plugins'
  systemctl restart volumio
fi
systemctl is-active hk-meter hk-hear
# without its Touch Display plugin, Volumio does not run the kiosk: the screen stays off
if systemctl is-active --quiet volumio-kiosk; then
  systemctl restart volumio-kiosk
  systemctl is-active volumio-kiosk
else
  echo "No screen: Volumio's Touch Display plugin is off. The rest of HK works without it"
fi
