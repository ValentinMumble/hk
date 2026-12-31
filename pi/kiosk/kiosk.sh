#!/bin/bash
# HK full screen, started by hk-kiosk in an X session of its own.
PAGE="${HK_PAGE:-https://hk.vumble.dev}"
AGENT_ENV="$HOME/hk-agent/.env"
PROFILE="$HOME/.config/hk-kiosk"
read -ra flags <<<"${CHROMIUM_FLAGS:-}"

setting() { sed -n "s/^$1=//p" "$AGENT_ENV"; }

openbox &

# With no network yet, or no time set, the browser would stay on an error page. After two minutes, HK opens from its own
# copy of the page.
for _ in $(seq 40); do
  curl -sfo /dev/null -m 3 "$PAGE" && break
  sleep 2
done

while true; do
  # The Pi may have been unplugged: no lock left behind, no "restore pages?"
  rm -f "$PROFILE"/Singleton*
  sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' \
    "$PROFILE/Default/Preferences" 2>/dev/null
  chromium \
    --kiosk \
    --user-data-dir="$PROFILE" \
    --ozone-platform=x11 \
    --password-store=basic \
    --force-device-scale-factor=1 \
    --touch-events=enabled \
    --disable-pinch \
    --no-first-run \
    --noerrdialogs \
    --disable-breakpad \
    --disable-crash-reporter \
    --disable-background-networking \
    --simulate-outdated-no-au='Tue, 31 Dec 2099 23:59:59 GMT' \
    "${flags[@]}" \
    "$PAGE/?screen#agent=$(setting AGENT_URL)&token=$(setting AGENT_TOKEN)"
  sleep 2
done
