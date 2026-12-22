adb install -r akademiq.apk
adb logcat -c
adb shell am start -W -n app.akademiq/.MainActivity
sleep 25
echo "=====PID $(adb shell pidof app.akademiq)"
echo "=====CRASH"; adb logcat -d -b crash | tail -60
echo "=====APP"; adb logcat -d | grep -iE "akademiq|capacitor|chromium|AndroidRuntime" | tail -120 | cut -c1-400
