#!/bin/bash
# Installs the new APK over the published one and checks that it opens and stays open.
[ -s previous.apk ] && adb install previous.apk
adb install -r akademiq.apk || exit 1
adb logcat -c
adb shell am start -W -n app.akademiq/.MainActivity
sleep 30
adb exec-out screencap -p > android-start.png
if [ -n "$(adb shell pidof app.akademiq)" ] && ! adb logcat -d -b crash | grep -q "Process: app.akademiq"; then echo "OK: the app opens"; else echo "FAILED"; adb logcat -d -b crash | tail -50; exit 1; fi
python3 - <<'P' || true
import base64, subprocess
subprocess.run(['convert', 'android-start.png', '-resize', '420x', '-quality', '45', 'small.jpg'], check=True)
print('SCREEN ' + base64.b64encode(open('small.jpg', 'rb').read()).decode())
P
