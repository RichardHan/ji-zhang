#!/usr/bin/env bash
set -euo pipefail

# Lock down guest egress before installing or starting the app. A rootable AOSP
# image is required; losing either firewall is a hard failure.
adb root
adb wait-for-device
for firewall in iptables ip6tables; do
  adb shell "$firewall -I OUTPUT 1 ! -o lo -j REJECT"
  adb shell "$firewall -C OUTPUT ! -o lo -j REJECT"
done
adb shell cmd statusbar collapse
adb shell settings put system system_locales zh-TW
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 0
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0

app=com.richardhan.jizhang
apk=android-shell/android/app/build/outputs/apk/debug/app-debug.apk
(cd dist && sha256sum --check SHA256SUMS.txt)
expected=$(cut -d' ' -f1 dist/SHA256SUMS.txt)
[[ $(sha256sum "$apk" | cut -d' ' -f1) == "$expected" ]]
[[ $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]]
[[ $(adb shell getprop ro.build.version.sdk | tr -d '\r') == 36 ]]

adb install "$apk"
adb shell pm clear "$app"
adb shell am start -W -n "$app/.MainActivity"
pid=$(adb shell pidof -s "$app" | tr -d '\r')
[[ "$pid" =~ ^[0-9]+$ ]]
port=$(adb forward tcp:0 "localabstract:webview_devtools_remote_$pid")
trap 'adb forward --remove "tcp:$port"' EXIT

APK_SHA256="$expected" node android-shell/screenshots/capture.mjs "$port"
