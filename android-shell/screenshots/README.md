# Android screenshot gallery

The Android APK workflow runs the existing Vue and Android regressions, packages
the normal debug APK, and then installs the verified APK in a fresh Pixel 6
profile with a rootable API 36 x86_64 AOSP image. The gallery entry point is
`bash android-shell/screenshots/run.sh` from the repository root after the
workflow has assembled and verified its APK. It needs Node 24, ADB, a booted
emulator, and the workflow's `GITHUB_SHA` and `dist/SHA256SUMS.txt`.

The PR build uses an ephemeral debug certificate and a fabricated, nonempty
Google client ID. Pushes to main and manual dispatches retain their existing
signing and Google configuration. If that configuration is absent, the
harness captures the actual unconfigured setup screen from the normal APK.
It then installs an isolated gallery-only APK from the same checkout with a
fabricated client ID to capture the signed-in states. That APK is runner-only.
The workflow checks the normal artifact's SHA-256 again after the gallery
build. The manifest and gallery identify which APK produced each image.

The harness blocks guest IPv4 and IPv6 egress before APK installation and
checks both firewall rules. It captures the original setup page before
injecting fixtures. After that it reloads the same Android WebView with
DevTools fixtures for Google login, the sample ledger, AI, speech, video and
location. Preferences is still the normal native implementation. All
unrecognized service requests fail. No test fixture is packaged in the app.
Android system account selection and permission prompts are outside this
offline gallery. The app's own Android WebView confirmation dialogs are
included.

## Quick-entry deep links

The home-screen widget and the launcher App Shortcuts open `jizhang://add/photo`,
`jizhang://add/voice` and `jizhang://add/manual`. At the end of the run the
harness sends each one with `adb shell am start -a android.intent.action.VIEW`
to the running app (warm start) and captures the screen it lands on with the
fixture camera and speech results (`38-quick-voice`, `39-quick-photo`,
`40-quick-manual`). The launcher widget itself is not captured.

## Share sheet

The app is also a share target: `ACTION_SEND` of text or `.eml` and `ACTION_SEND` /
`ACTION_SEND_MULTIPLE` of `image/*` open `MainActivity`. After the quick-entry captures the
harness sends the same intents another app would (`am start -a android.intent.action.SEND`):
free-form text (`41-share-text`, `42-share-text-review`), a fabricated receipt PNG
(`share-fixture-receipt.png`, pushed to the emulator's Pictures folder and shared as a
`content://media/...` URI and read straight into 待確認, `43-share-image`) and receipt text that goes
straight to the invoice import (`45-share-receipt`). The image goes through the real native
copy, downscale and on-device OCR; the AI call is answered by the fixture. Warm start only.

## Payment-notification capture

The last two screens exercise the real `NotificationCaptureService` on the
emulator. The harness grants notification access with
`adb shell cmd notification allow_listener`, turns the feature on, allowlists
`com.android.shell` as a custom app, and posts one fabricated LINE Pay-style
notification with `adb shell cmd notification post`. The listener queues it on
the device and the app drains it into 待確認 (`46-notification-settings`,
`47-review-notification`). Access is revoked again afterwards.

## Screen inventory

| Route | App screen and implemented states | Gallery |
| --- | --- | --- |
| `/setup` | Google sign-in, missing configuration, signed-in sheet chooser, link or create sheet, errors | Fresh setup, signed-in sheet chooser |
| `/` | AI text input, missing key, speech result/error, recent ledger rows, receipt camera/file actions and feature shortcuts | Without key, with key, dictation result, 錄音記帳 opened from the quick-entry deep link |
| `/add` | Manual expense/income form and field validation | Expense, income, opened from the 手動輸入 quick-entry deep link |
| `/review` | Empty list, draft per source, inline edit, skip, duplicate and missing-field warnings, photo details, confirmation result and uncertain-write retry | Empty, manual draft, editor, AI draft, photo, retry state and stop-retry confirmation, 拍照記帳 opened from the quick-entry deep link |
| `/list` | Ledger search, empty results, edit form, delete confirmation, refresh error | Populated, edit, delete confirmation, no matches |
| `/summary` | Month navigation, empty/populated category chart, optional AI observation and errors | Populated, AI observation, empty |
| `/settings` | Account, linked sheet, create/replace/disconnect sheet, key/model/custom model, saved notice and errors | Existing settings, disconnect and create confirmations, saved |
| `/notifications` | Payment-notification switch, access / service / battery status with recovery steps (Android 13+ restricted settings, rebind, 不受限制), preset and custom app allowlist, AI fallback opt-in, privacy notes | Running with one custom app; the resulting 推播通知 draft on `/review` |
| `/invoice` | Text/QR/file input, candidate editor, share handling, duplicate/missing-field and parse errors | Input, candidate |
| `/share` | Text or screenshots shared from the Android share sheet, AI or on-device OCR choice, failed images kept for retry | Shared text, AI result in review, shared image, OCR result in review |
| `/mail` | Paste/file/share, attachment chooser, bill summary, card purchase/refund/reversal/decline, invoice candidate | Input, bill, card purchase, invoice candidate, declined card |
| `/video` | Capture/file input, optional audio, processing, candidate list, transcript and notice | Input, candidate |
| `/location` | Consent and lookup options, tracking, qualifying stay, optional place lookup, suggestions/no suggestions and errors | Input, detected stay, suggestions |

Startup loading and asynchronous errors are transient. The existing app unit
tests exercise additional data and failure cases independently of screenshot
capture.

## Viewing and privacy

Each successful capture produces `screenshot-gallery/index.html`,
`manifest.json`, and a portrait PNG per state. Extract the ZIP and open
`index.html` for a mobile-width gallery with embedded previews and full-size
image links. The
manifest records the checked-out commit, installed APK SHA-256, measured
emulator properties and per-image hashes. The capture step asserts the route
and a state-specific visible text marker before reading the Android
framebuffer. It verifies dimensions, decodability, and that screenshots are
neither blank nor exact duplicates.

GitHub Actions job summaries strip `data:` URIs and cannot inline files from
an artifact ZIP, so CI does two things:

- It always uploads the gallery as the 14-day `ji-zhang-android-screenshots`
  artifact and links it from the run summary.
- For public repositories only, a separate `publish-screenshots` job (the only
  job with `contents: write`) copies the PNGs and `manifest.json` into
  `runs/<run id>/` on an orphan `ci-screenshots` branch and writes an inline
  thumbnail grid, with each screen name, to the run's Summary page using
  `raw.githubusercontent.com` URLs. The branch keeps only the newest 6 runs and is
  force-pushed as a single commit on every publish, so it cannot grow without
  bound. Pull requests from forks and Dependabot do not publish (their token is
  read-only).

Because those images are publicly readable, they must only ever contain the
fabricated data in `fixture.js`. The emulator has no network, every outside
request is answered by the fixture (or fails the run), and the publish job
refuses to run if the artifact holds anything other than PNGs, `manifest.json`
and `index.html`. Never add a screen that shows real ledger data, keys or tokens.

## Emulator APK

The downloadable phone APK is `arm64-v8a` only (LiteRT-LM native libraries
would push an all-ABI APK over the 100 MB cap), but the CI emulator is
`x86_64`. The workflow therefore builds a second, throw-away APK from the same
source with `-Pjizhang.abis=x86_64` and installs that for the screenshots; the
manifest labels it `emulator`. The phone APK is asserted to contain only
`arm64-v8a` libraries. On the emulator the app installs and runs, but on-device
local AI is not exercised.
