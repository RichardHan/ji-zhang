package com.richardhan.jizhang;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Local notifications for monthly budget reminders (快到上限／超支). Nothing leaves the phone. */
@CapacitorPlugin(name = "BudgetAlert", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public final class BudgetAlertPlugin extends Plugin {
    static final String CHANNEL_ID = "budget_alerts";
    // Notification ids 41000+ so they never collide with anything else the app may post later.
    private static final int ID_BASE = 41000;

    private boolean needsRuntimePermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU;
    }

    private JSObject status() {
        JSObject result = new JSObject();
        result.put("enabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        result.put("canAsk", needsRuntimePermission() && getPermissionState("notifications") != PermissionState.GRANTED);
        return result;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (!needsRuntimePermission() || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve(status());
            return;
        }
        requestPermissionForAlias("notifications", call, "permissionResult");
    }

    @PermissionCallback
    private void permissionResult(PluginCall call) {
        if (call != null) call.resolve(status());
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("找不到通知設定頁，請到系統設定 > 應用程式 > 拾帳 > 通知 開啟。");
        }
    }

    private void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "預算提醒", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("分類快到每月預算或超支時提醒");
        manager.createNotificationChannel(channel);
    }

    @PluginMethod
    public void show(PluginCall call) {
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        int slot = call.getInt("slot", 0);
        if (title.isEmpty()) {
            call.reject("缺少提醒標題。");
            return;
        }
        Context context = getContext();
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (!manager.areNotificationsEnabled()
                || (needsRuntimePermission() && getPermissionState("notifications") != PermissionState.GRANTED)) {
            JSObject result = new JSObject();
            result.put("posted", false);
            call.resolve(result);
            return;
        }
        ensureChannel(context);
        Intent open = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_budget)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setContentIntent(tap)
                .setAutoCancel(true);
        try {
            // One slot per budget line, so a later 超支 replaces the earlier 快到上限.
            manager.notify(ID_BASE + Math.max(0, Math.min(slot, 999)), builder.build());
        } catch (SecurityException e) {
            JSObject result = new JSObject();
            result.put("posted", false);
            call.resolve(result);
            return;
        }
        JSObject result = new JSObject();
        result.put("posted", true);
        call.resolve(result);
    }
}
