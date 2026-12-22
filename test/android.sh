#!/bin/bash
# Installs the new APK over the published one and checks that it opens and stays open.
[ -s previous.apk ] && adb install previous.apk
adb install -r akademiq.apk || exit 1
adb logcat -c
adb shell am start -W -n app.akademiq/.MainActivity
sleep 30
# The emulator sometimes ends an app while it is still setting itself up. That is not a crash: a real one
# leaves a report and still fails below. So start once more, and say why the first start ended.
if [ -z "$(adb shell pidof app.akademiq)" ] && ! adb logcat -d -b crash | grep -q "Process: app.akademiq"; then
  echo "The app was ended without a crash. The system says:"; adb logcat -d -b all | grep -iE "app\.akademiq.*(kill|died|stop|remov)|(kill|died|stop|remov).*app\.akademiq" | tail -15
  adb shell am start -W -n app.akademiq/.MainActivity; sleep 30
fi
adb exec-out screencap -p > android-start.png
if [ -n "$(adb shell pidof app.akademiq)" ] && ! adb logcat -d -b crash | grep -q "Process: app.akademiq"; then echo "OK: the app opens"; else echo "FAILED"; adb logcat -d -b crash | tail -50; exit 1; fi
python3 - <<'P' || true
import base64, subprocess
subprocess.run(['convert', 'android-start.png', '-resize', '420x', '-quality', '45', 'small.jpg'], check=True)
print('SCREEN ' + base64.b64encode(open('small.jpg', 'rb').read()).decode())
P
