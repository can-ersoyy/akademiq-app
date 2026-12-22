#!/bin/bash
# Starts the new APK on an emulator: as an update of the published version, and freshly installed.
# Nothing is published unless the first screen really appears both times.
check() {
  adb logcat -c
  adb shell am start -W -n app.akademiq/.MainActivity
  for i in $(seq 24); do
    sleep 5
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    if adb shell cat /sdcard/ui.xml | grep -qE "Choose|Courses"; then sleep 25; break; fi
  done
  adb exec-out screencap -p > "android-$1.png"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  if [ -n "$(adb shell pidof app.akademiq)" ] && adb shell cat /sdcard/ui.xml | grep -qE "Choose|Courses"; then echo "OK: $1"; else
    echo "FAILED: $1"; adb logcat -d -b crash | tail -50; adb logcat -d | grep -iE "capacitor|chromium" | tail -60; exit 1; fi
}
if [ -s previous.apk ]; then adb install previous.apk && adb shell am start -W -n app.akademiq/.MainActivity; sleep 15; adb install -r akademiq.apk || exit 1; check update; adb uninstall app.akademiq; fi
adb install akademiq.apk || exit 1
check fresh
adb logcat -d | grep -iE "Capgo|capacitor.*error" | tail -30 | cut -c1-300
