package com.richardhan.jizhang;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.widget.RemoteViews;
import java.util.HashMap;
import java.util.Map;

/**
 * 「拾帳 記一筆」 home-screen widget: 拍照記帳, 錄音記帳 and 手動輸入. Plain RemoteViews
 * (no Glance/Compose dependency). Each button is an immutable PendingIntent that opens
 * MainActivity with the matching jizhang://add/... deep link. There is no data on the
 * widget, so it never needs periodic updates or Google Sheets access.
 */
public final class QuickEntryWidgetProvider extends AppWidgetProvider {
    // Height at which the header row fits (roughly two launcher rows).
    static final int TALL_MIN_HEIGHT_DP = 100;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) update(context, manager, id);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        update(context, manager, id);
    }

    private static void update(Context context, AppWidgetManager manager, int id) {
        RemoteViews views;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // The launcher picks the largest layout that fits each size it shows the widget at.
            Map<SizeF, RemoteViews> layouts = new HashMap<>();
            layouts.put(new SizeF(110f, 40f), views(context, R.layout.widget_quick_entry_compact));
            layouts.put(new SizeF(110f, TALL_MIN_HEIGHT_DP), views(context, R.layout.widget_quick_entry));
            views = new RemoteViews(layouts);
        } else {
            Bundle options = manager.getAppWidgetOptions(id);
            int minHeight = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
            views = views(context, minHeight >= TALL_MIN_HEIGHT_DP
                    ? R.layout.widget_quick_entry : R.layout.widget_quick_entry_compact);
        }
        manager.updateAppWidget(id, views);
    }

    static RemoteViews views(Context context, int layout) {
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);
        views.setOnClickPendingIntent(R.id.quick_photo, pendingIntent(context, QuickEntry.PHOTO, 1));
        views.setOnClickPendingIntent(R.id.quick_voice, pendingIntent(context, QuickEntry.VOICE, 2));
        views.setOnClickPendingIntent(R.id.quick_manual, pendingIntent(context, QuickEntry.MANUAL, 3));
        return views;
    }

    private static PendingIntent pendingIntent(Context context, String action, int requestCode) {
        return PendingIntent.getActivity(context, requestCode, QuickEntry.intent(context, action),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
