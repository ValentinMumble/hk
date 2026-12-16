#!/bin/sh
# Renders design/app-icon.svg to public/icon.png (512px, the web app's and the iPhone's icon) with headless Chrome
# (macOS), and to public/favicon.svg (the browser tab's). Run it after changing the SVG.
set -e
here=$(cd "$(dirname "$0")" && pwd)
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
work=$(mktemp -d)
printf '<html><body style="margin:0"><img src="file://%s/app-icon.svg" width="512" height="512"></body></html>' \
  "$here" >"$work/icon.html"
"$chrome" --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --user-data-dir="$work/profile" \
  --window-size=512,512 --screenshot="$work/icon.png" "file://$work/icon.html" 2>/dev/null
mv "$work/icon.png" "$here/../public/icon.png"
rm -r "$work"
# The browser tab's: the same drawing, its corners rounded.
sed 's/<rect width="1024" height="1024" /&rx="224" /' "$here/app-icon.svg" >"$here/../public/favicon.svg"
