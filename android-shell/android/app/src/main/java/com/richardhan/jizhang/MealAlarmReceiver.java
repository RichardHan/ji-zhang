package com.richardhan.jizhang;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The 15-minute alarm, plus re-arming after a reboot or an app update. */
public class MealAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (MealAlarms.ACTION_ALARM.equals(action) && MealReminderStore.enabled(context)) {
            MealAlarms.runJob(context);
        }
        // Always chain the next alarm here too, so one failed job never stops the reminder.
        MealAlarms.schedule(context);
    }
}
