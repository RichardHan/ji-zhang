package com.richardhan.jizhang;

import android.app.Notification;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import java.util.Set;

/**
 * Reads payment/bank notifications from the apps the user allowlisted (#11). Requires the
 * user to grant 通知存取權 in Android settings; the in-app switch is off by default. Only
 * notifications that pass {@link NotificationCapture#rejection} are queued (on the device)
 * for the web app, which turns them into 待確認 drafts. Nothing is sent anywhere from here.
 */
public class NotificationCaptureService extends NotificationListenerService {
    private static final String TAG = "NotificationCapture";

    @Override
    public void onListenerConnected() {
        Log.i(TAG, "Listener connected");
        NotificationCaptureStore.setConnected(this, true);
        // Catch up on notifications posted while the service was not bound (One UI
        // battery saving, app update). Seen ids make this idempotent.
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) for (StatusBarNotification sbn : active) handle(sbn);
        } catch (RuntimeException e) {
            Log.w(TAG, "Could not read active notifications", e);
        }
    }

    @Override
    public void onListenerDisconnected() {
        NotificationCaptureStore.setConnected(this, false);
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handle(sbn);
        } catch (RuntimeException e) {
            // Redacted (Android 15 sensitive content) or unusual extras must never crash us.
            Log.w(TAG, "Skipped a notification", e);
        }
    }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null || sbn.getNotification() == null) return;
        String packageName = sbn.getPackageName();
        boolean enabled = NotificationCaptureStore.enabled(this);
        Set<String> allowlist = NotificationCaptureStore.packages(this);
        // Check the allowlist before touching any notification content.
        if (!enabled || !NotificationCapture.packageAllowed(packageName, allowlist, getPackageName())) return;
        Notification notification = sbn.getNotification();
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0 || sbn.isOngoing()) return;

        Bundle extras = notification.extras;
        if (extras == null) return;
        String title = NotificationCapture.normalize(extras.getCharSequence(Notification.EXTRA_TITLE));
        String conversation = NotificationCapture.normalize(extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE));
        String text = NotificationCapture.normalize(body(extras));
        String rejected = NotificationCapture.rejection(true, packageName, allowlist, getPackageName(), title, conversation, text);
        // Logs carry the package and the reason only, never notification text.
        if (rejected != null) {
            Log.i(TAG, "Ignored " + packageName + ": " + rejected);
            return;
        }
        boolean queued = NotificationCaptureStore.offer(this, packageName, title, text, sbn.getPostTime(), System.currentTimeMillis());
        Log.i(TAG, (queued ? "Queued " : "Repeat from ") + packageName);
        // A payment during a meal window means that meal is already being recorded.
        if (queued) MealReminderStore.notePayment(this, sbn.getPostTime());
    }

    private static CharSequence body(Bundle extras) {
        CharSequence big = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (big != null && big.length() > 0) return big;
        CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null && lines.length > 0) return join(lines);
        // MessagingStyle (LINE official accounts): use the newest message text.
        Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (messages != null && messages.length > 0 && messages[messages.length - 1] instanceof Bundle) {
            CharSequence latest = ((Bundle) messages[messages.length - 1]).getCharSequence("text");
            if (latest != null && latest.length() > 0) return latest;
        }
        return extras.getCharSequence(Notification.EXTRA_TEXT);
    }

    private static CharSequence join(CharSequence[] lines) {
        StringBuilder out = new StringBuilder();
        for (CharSequence line : lines) {
            if (line == null) continue;
            if (out.length() > 0) out.append('\n');
            out.append(line);
        }
        return out;
    }
}
