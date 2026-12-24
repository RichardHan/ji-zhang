package com.richardhan.jizhang;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Collections;
import java.util.List;

/**
 * Settings, habits and recent stays of the missed-meal reminder. Location never leaves the
 * phone except a stay's rounded point for the restaurant lookup in {@link MealPlaces}.
 */
@CapacitorPlugin(name = "MealReminder", permissions = {
    @Permission(alias = "location", strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }),
    @Permission(alias = "background", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
})
public final class MealReminderPlugin extends Plugin {

    private JSObject status() {
        PowerManager power = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        return new JSObject()
                .put("enabled", MealReminderStore.enabled(getContext()))
                .put("location", MealReminderEngine.hasLocation(getContext()))
                .put("precise", androidx.core.content.ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED)
                .put("background", MealReminderEngine.hasLocation(getContext()) && MealReminderEngine.hasBackground(getContext()))
                .put("notifications", MealNotifier.allowed(getContext()))
                .put("battery", power != null && power.isIgnoringBatteryOptimizations(getContext().getPackageName()))
                .put("habits", MealReminderStore.habits(getContext()).size());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void requestLocation(PluginCall call) {
        if (MealReminderEngine.hasLocation(getContext())) call.resolve(status());
        else requestPermissionForAlias("location", call, "permissionDone");
    }

    /** Android 11+ shows the app's location settings, where 「一律允許」 must be picked. */
    @PluginMethod
    public void requestBackground(PluginCall call) {
        if (!MealReminderEngine.hasLocation(getContext())) {
            call.reject("請先允許使用位置。");
        } else if (MealReminderEngine.hasBackground(getContext())) {
            call.resolve(status());
        } else {
            requestPermissionForAlias("background", call, "permissionDone");
        }
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || MealNotifier.allowed(getContext())) call.resolve(status());
        else requestPermissionForAlias("notifications", call, "permissionDone");
    }

    @PermissionCallback
    private void permissionDone(PluginCall call) {
        if (call != null) call.resolve(status());
    }

    /** The app's own settings page, for permissions Android no longer asks for in a dialog. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("無法開啟設定。");
        }
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        MealReminderStore.setEnabled(getContext(), on);
        MealAlarms.schedule(getContext());
        call.resolve(status());
    }

    /** Recent records from the sheet and the 待確認 list, so a recorded meal is not reminded. */
    @PluginMethod
    public void syncEntries(PluginCall call) {
        JSArray entries = call.getArray("entries", new JSArray());
        long now = System.currentTimeMillis();
        if (!MealReminderStore.enabled(getContext())) {
            call.resolve();
            return;
        }
        execute(() -> {
            MealReminderStore.syncEntries(getContext(), entries, now);
            MealReminderEngine.recheck(getContext());
            call.resolve();
        });
    }

    @PluginMethod
    public void listHabits(PluginCall call) {
        JSArray out = new JSArray();
        List<MealLogic.Habit> habits = MealReminderStore.habits(getContext());
        Collections.sort(habits, (a, b) -> a.meal != b.meal ? a.meal - b.meal : Integer.compare(a.weekday, b.weekday));
        for (MealLogic.Habit h : habits) {
            out.put(new JSObject().put("id", h.id).put("when", MealLogic.habitWhen(h)).put("label", MealLogic.habitLabel(h))
                    .put("area", h.area).put("learnedAt", h.learnedAt));
        }
        call.resolve(new JSObject().put("habits", out));
    }

    @PluginMethod
    public void deleteHabit(PluginCall call) {
        String id = call.getString("id", "");
        execute(() -> {
            MealReminderStore.deleteHabit(getContext(), id);
            call.resolve();
        });
    }

    private static JSObject json(MealReminderStore.Record r) {
        JSArray places = new JSArray();
        for (String p : r.places) places.put(p);
        String place = r.places.isEmpty() ? null : r.places.get(0);
        return new JSObject().put("id", r.id).put("date", r.date).put("meal", MealLogic.MEAL_NAMES[r.meal])
                .put("start", r.start).put("end", r.end).put("minutes", Math.max(0, (r.end - r.start) / MealLogic.MINUTE))
                .put("area", r.area).put("places", places).put("status", r.status)
                .put("text", MealLogic.reminderText(r.stay(), r.meal, r.area, place));
    }

    @PluginMethod
    public void listStays(PluginCall call) {
        List<MealReminderStore.Record> records = MealReminderStore.records(getContext());
        Collections.sort(records, (a, b) -> Long.compare(b.start, a.start));
        JSArray out = new JSArray();
        for (int i = 0; i < records.size() && i < 12; i++) out.put(json(records.get(i)));
        call.resolve(new JSObject().put("stays", out));
    }

    @PluginMethod
    public void getStay(PluginCall call) {
        MealReminderStore.Record r = MealReminderStore.record(getContext(), call.getString("id", ""));
        if (r == null) call.reject("找不到這次停留，可能已超過兩週。");
        else call.resolve(json(r));
    }

    /** status: 'recorded' after 補記, 'dismissed' for 不用記. */
    @PluginMethod
    public void resolveStay(PluginCall call) {
        String id = call.getString("id", "");
        String status = call.getString("status", "");
        execute(() -> {
            if ("recorded".equals(status)) MealReminderEngine.recorded(getContext(), id);
            else if ("dismissed".equals(status)) MealReminderEngine.noExpense(getContext(), id);
            call.resolve();
        });
    }

    @PluginMethod
    public void testReminder(PluginCall call) {
        execute(() -> {
            MealReminderStore.Record r = MealReminderEngine.demo(getContext());
            call.resolve(json(r));
        });
    }
}
