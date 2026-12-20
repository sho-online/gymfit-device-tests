#!/usr/bin/env bash
set -x
adb wait-for-device
adb root || true
sleep 2
adb wait-for-device
adb shell getprop ro.build.version.release
adb shell wm size 1170x2532
adb shell wm density 480
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb shell input keyevent 82 || true
adb shell pm list packages | grep -i chrome || echo "NO_CHROME_PACKAGE"
adb shell 'echo "chrome --remote-debugging-port=9222 --disable-fre --no-first-run --no-default-browser-check --disable-notifications-fre --disable-fre-lite" > /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent com.android.chrome
adb shell am force-stop com.android.chrome
adb shell am start -n com.android.chrome/com.google.android.apps.chrome.Main -d about:blank
adb forward tcp:9222 localabstract:chrome_devtools_remote
for i in $(seq 1 40); do
  if curl -s --max-time 2 http://127.0.0.1:9222/json/version > /tmp/ver.json; then echo "CDP OK"; cat /tmp/ver.json; break; fi
  sleep 2
done
curl -s --max-time 3 http://127.0.0.1:9222/json/list | head -c 1500 || true
mkdir -p out
# dismiss Chrome first-run / notifications promo that covers the page on a fresh profile
adb shell input tap 586 1851 || true
sleep 2
sleep 2
adb exec-out screencap -p > out/00-chrome-after-fre.png || true
node scripts/run.mjs --url=https://gym-fit.nada3tia-1100.workers.dev/ --out=out --label=android --adb
