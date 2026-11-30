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

## Screen inventory

| Route | App screen and implemented states | Gallery |
| --- | --- | --- |
| `/setup` | Google sign-in, missing configuration, signed-in sheet chooser, link or create sheet, errors | Fresh setup, signed-in sheet chooser |
| `/` | AI text input, missing key, speech result/error, recent ledger rows, receipt camera/file actions and feature shortcuts | Without key, with key, dictation result |
| `/add` | Manual expense/income form and field validation | Expense, income |
| `/review` | Empty list, draft per source, inline edit, skip, duplicate and missing-field warnings, photo details, confirmation result and uncertain-write retry | Empty, manual draft, editor, AI draft, photo, retry state and stop-retry confirmation |
| `/list` | Ledger search, empty results, edit form, delete confirmation, refresh error | Populated, edit, delete confirmation, no matches |
| `/summary` | Month navigation, empty/populated category chart, optional AI observation and errors | Populated, AI observation, empty |
| `/settings` | Account, linked sheet, create/replace/disconnect sheet, key/model/custom model, saved notice and errors | Existing settings, disconnect and create confirmations, saved |
| `/invoice` | Text/QR/file input, candidate editor, share handling, duplicate/missing-field and parse errors | Input, candidate |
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

GitHub Actions job summaries have no private inline attachment hosting.
Relative image links into an artifact ZIP do not provide an inline contact
sheet. For private repositories the workflow uploads a separate 14-day gallery
artifact and links it from the authenticated run summary. GitHub requires
repository access to download artifacts from a private repository.
RichardHan/ji-zhang is public, so CI validates the images on the runner and
omits the gallery upload. The private preview on this repository is to use
the same capture command in an authorized emulator workspace and open the
generated index there.
