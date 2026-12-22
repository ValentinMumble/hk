#!/bin/bash
# The root part of screen/install-pi.sh, run on the Pi with sudo from the folder it copied there.
set -euo pipefail
cd "$(dirname "$0")"

# The meter
install -d -o volumio -g volumio /home/volumio/hk-screen
install -o volumio -g volumio -m 755 meter/meter.py meter/tap.py /home/volumio/hk-screen/
install -m 644 meter/hk-meter.service /etc/systemd/system/hk-meter.service
systemctl daemon-reload
systemctl enable hk-meter >/dev/null 2>&1
systemctl restart hk-meter

# The CD player (EP/BC-1) or any USB microphone: names what it hears; it waits for one
install -o volumio -g volumio -m 755 hear/hear.py /home/volumio/hk-screen/
install -m 644 hear/hk-hear.service /etc/systemd/system/hk-hear.service
systemctl daemon-reload
systemctl enable hk-hear >/dev/null 2>&1
systemctl restart hk-hear

# The plugin, and Volumio's list of plugins (read when Volumio starts)
PLUGIN=/data/plugins/audio_interface/hk_meter
SETTINGS=/data/configuration/audio_interface/hk_meter
mkdir -p "$PLUGIN" "$SETTINGS"
cp -r plugin/. "$PLUGIN/"
[ -f "$SETTINGS/config.json" ] || echo '{}' >"$SETTINGS/config.json"
chown -R volumio:volumio "$PLUGIN" "$SETTINGS"
ADDED=$(python3 - <<'PYTHON'
import json
plugins_file = '/data/configuration/plugins.json'
with open(plugins_file) as source:
    plugins = json.load(source)
interfaces = plugins.setdefault('audio_interface', {})
if 'hk_meter' in interfaces:
    print('no')
else:
    interfaces['hk_meter'] = {'enabled': {'type': 'boolean', 'value': True}, 'status': {'type': 'string', 'value': 'STARTED'}}
    with open(plugins_file, 'w') as target:
        json.dump(plugins, target, indent=4)
    print('yes')
PYTHON
)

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

if [ "$ADDED" = yes ]; then
  echo 'Restarting Volumio, which loads the plugin'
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
