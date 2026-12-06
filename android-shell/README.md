# android-shell

Capacitor Android 包裝，用來把 `app/` 裡的 Vue 記帳介面打成 APK。`webDir` 指向 `../app/dist`，請先在 `app/` 執行 `npm ci && npm run build`，再在這裡執行 `npx cap sync android`。

應用程式 ID 仍是 `com.richardhan.jizhang`，可覆蓋安裝先前的版本。說明見 `docs/android-apk.md`。

## 推播通知記帳（NotificationListenerService）

`NotificationCaptureService` 只在使用者於 App 的「設定 → 推播通知記帳」開啟功能、並在 Android 設定授與「通知存取權」後才會讀取通知，而且只讀使用者勾選的支付／銀行 App。聊天、簡訊、郵件 App 一律不讀；含驗證碼／OTP 或沒有金額的通知直接丟棄。符合的通知先存在手機上的佇列（`NotificationCaptureStore`，App 被關掉也不會遺失），App 開啟或回到前景時再整理進待確認清單，確認後才寫入試算表。

側載安裝在 Android 13 以上要先到「應用程式資訊 → 右上角選單 → 允許受限制的設定」，才能開啟通知存取權。測試用指令：

```sh
adb shell cmd notification allow_listener com.richardhan.jizhang/com.richardhan.jizhang.NotificationCaptureService
adb shell "cmd notification post -S bigtext -t 'LINE Pay' test '付款完成，商店名稱：範例茶舖，付款金額：NT\$135'"
```

（第二條要先在 App 裡把 `com.android.shell` 加進自訂 App。）
