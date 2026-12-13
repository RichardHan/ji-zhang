package com.richardhan.jizhang;

import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;

/** Settings, status and the capture queue for {@link NotificationCaptureService} (#11). */
@CapacitorPlugin(name = "NotificationCapture")
public final class NotificationCapturePlugin extends Plugin {
    // Preset apps, for the 已安裝 badge (declared in <queries> for package visibility).
    private static final String[] PRESETS = {
        "jp.naver.line.android", "com.jkos.app", "com.pxpayplus.app", "com.easycard.wallet",
        "tw.com.icash.a.icashpay", "com.google.android.apps.walletnfcrel", "com.samsung.android.spay",
        "com.esunbank.ESUNWALLET", "com.esunbank", "com.cathaybk.mymobibank.android",
        "com.chinatrust.mobilebank", "tw.com.taishinbank.richart", "tw.com.taishinbank.ccapp",
        "tw.com.taishinbank.mobile", "com.fubon.aibank", "com.sinopac.dawho", "com.linebank.tw",
    };

    @Override
    public void load() {
        // Retained, so a capture during a cold start reaches the listener once it attaches.
        NotificationCaptureStore.setListener(() -> getBridge().execute(() ->
                notifyListeners("captured", new JSObject(), true)));
    }

    @Override
    protected void handleOnDestroy() {
        NotificationCaptureStore.setListener(null);
    }

    private ComponentName component() {
        return new ComponentName(getContext(), NotificationCaptureService.class);
    }

    private boolean hasAccess() {
        return NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
    }

    private JSObject status() {
        boolean access = hasAccess();
        PowerManager power = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        JSArray installed = new JSArray();
        PackageManager pm = getContext().getPackageManager();
        for (String id : PRESETS) {
            try {
                pm.getPackageInfo(id, 0);
                installed.put(id);
            } catch (PackageManager.NameNotFoundException ignored) {
                // Not installed.
            }
        }
        return new JSObject()
                .put("enabled", NotificationCaptureStore.enabled(getContext()))
                .put("packages", new JSArray(NotificationCaptureStore.packages(getContext())))
                .put("access", access)
                .put("connected", access && NotificationCaptureStore.connected(getContext()))
                .put("batteryUnrestricted", power != null && power.isIgnoringBatteryOptimizations(getContext().getPackageName()))
                .put("sdk", Build.VERSION.SDK_INT)
                .put("installed", installed)
                .put("queued", NotificationCaptureStore.pending(getContext()).length());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        JSArray packages = call.getArray("packages", new JSArray());
        if (enabled == null) {
            call.reject("缺少 enabled。");
            return;
        }
        try {
            List<String> ids = packages.toList();
            NotificationCaptureStore.setConfig(getContext(), enabled, ids);
        } catch (JSONException e) {
            call.reject("App 清單格式錯誤。");
            return;
        }
        if (enabled && hasAccess() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            NotificationListenerService.requestRebind(component());
        }
        call.resolve(status());
    }

    private void open(PluginCall call, Intent primary, Intent fallback) {
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(primary);
                call.resolve();
            } catch (ActivityNotFoundException | SecurityException e) {
                try {
                    getActivity().startActivity(fallback);
                    call.resolve();
                } catch (ActivityNotFoundException | SecurityException again) {
                    call.reject("無法開啟系統設定，請到「設定 → 通知 → 進階設定 → 通知存取權」手動開啟。");
                }
            }
        });
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        Intent list = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent detail = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                    .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component().flattenToString());
            open(call, detail, list);
        } else {
            open(call, list, new Intent(Settings.ACTION_SETTINGS));
        }
    }

    @PluginMethod
    public void openAppDetails(PluginCall call) {
        Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null));
        open(call, details, new Intent(Settings.ACTION_SETTINGS));
    }

    @PluginMethod
    public void requestBatteryUnrestricted(PluginCall call) {
        Intent request = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.fromParts("package", getContext().getPackageName(), null));
        open(call, request, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    }

    @PluginMethod
    public void rebind(PluginCall call) {
        if (!hasAccess()) {
            call.reject("尚未取得通知存取權。");
            return;
        }
        NotificationListenerService.requestRebind(component());
        call.resolve();
    }

    @PluginMethod
    public void pending(PluginCall call) {
        JSONArray queue = NotificationCaptureStore.pending(getContext());
        call.resolve(new JSObject().put("items", queue));
    }

    @PluginMethod
    public void ack(PluginCall call) {
        try {
            List<String> ids = call.getArray("ids", new JSArray()).toList();
            NotificationCaptureStore.ack(getContext(), new ArrayList<>(ids));
            call.resolve();
        } catch (JSONException e) {
            call.reject("ids 格式錯誤。");
        }
    }
}
