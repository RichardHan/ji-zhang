#!/usr/bin/env bash
set -euo pipefail

# Lock down guest egress before installing or starting the app. A rootable AOSP
# image is required; losing either firewall is a hard failure.
# adbd can still be settling right after boot, so retry the root restart a few times.
for attempt in 1 2 3 4 5; do
  adb wait-for-device
  if adb root; then break; fi
  [[ "$attempt" -lt 5 ]] || exit 1
  sleep 5
done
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
# A busy CI emulator can ANR the launcher in the background; its system dialog then sits on top
# of the app and hides window.confirm() dialogs from the capture. Don't show background ANRs.
adb shell settings put secure anr_show_background 0
adb shell settings put global hide_error_dialogs 1 || true

app=com.richardhan.jizhang
(cd dist && sha256sum --check SHA256SUMS.txt)
read -r expected _ < dist/SHA256SUMS.txt
# dist/ holds the phone (arm64-v8a) APK; the x86_64 emulator cannot install it, so
# the workflow builds a same-source x86_64 APK just for the screenshots.
emulator_apk="${RUNNER_TEMP:?}/emulator-apk/ji-zhang-emulator-x86_64.apk"
emulator_hash=$(sha256sum "$emulator_apk" | cut -d' ' -f1)
[[ $(git rev-parse HEAD) == "${GITHUB_SHA:?}" ]]
[[ $(adb shell getprop ro.build.version.sdk | tr -d '\r') == 36 ]]
printf 'Emulator %s · Android API %s · %s\n' \
  "$(adb shell getprop ro.product.model | tr -d '\r')" \
  "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" \
  "$(adb shell getprop ro.build.fingerprint | tr -d '\r')"

capture() (
  local apk=$1 hash=$2 kind=$3 mode=$4 pid port
  adb install "$apk"
  adb shell pm clear "$app"
  adb shell am start -W -n "$app/.MainActivity"
  pid=$(adb shell pidof -s "$app" | tr -d '\r')
  [[ "$pid" =~ ^[0-9]+$ ]]
  port=$(adb forward tcp:0 "localabstract:webview_devtools_remote_$pid")
  trap 'adb forward --remove "tcp:$port"' EXIT
  APK_SHA256="$hash" APK_KIND="$kind" CAPTURE_MODE="$mode" node android-shell/screenshots/capture.mjs "$port"
)

if [[ "${GALLERY_VARIANT:-}" == true ]]; then
  capture "$emulator_apk" "$emulator_hash" emulator login
  adb uninstall "$app"
  variant="${RUNNER_TEMP:?}/gallery-apk/ji-zhang-gallery-only.apk"
  capture "$variant" "$(sha256sum "$variant" | cut -d' ' -f1)" gallery-only signed-in
else
  kind=emulator
  [[ "${GITHUB_EVENT_NAME:-}" != pull_request ]] || kind=pr-validation
  capture "$emulator_apk" "$emulator_hash" "$kind" all
fi
