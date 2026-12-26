package com.richardhan.jizhang;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

/**
 * Wake-ups for the missed-meal reminder: an inexact, Doze-tolerant alarm every 15 minutes in
 * the 午餐 (11:00-14:00) and 晚餐 (17:00-20:30) windows plus one check 30 minutes after each,
 * Taipei time; about 30 a day and none at other hours. Each alarm runs {@link MealCheckJob}.
 */
final class MealAlarms {
    static final String ACTION_ALARM = "com.richardhan.jizhang.MEAL_ALARM";
    private static final int JOB_ID = 0x4d45414c;

    private MealAlarms() {}

    private static PendingIntent alarm(Context c) {
        Intent i = new Intent(c, MealAlarmReceiver.class).setAction(ACTION_ALARM);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Sets the next alarm when the reminder is on, cancels it otherwise. */
    static void schedule(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        if (!MealReminderStore.enabled(c)) {
            am.cancel(alarm(c));
            return;
        }
        long next = MealLogic.nextAlarm(System.currentTimeMillis());
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm(c));
    }

    static void runJob(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        ComponentName service = new ComponentName(c, MealCheckJob.class);
        int result = JobScheduler.RESULT_FAILURE;
        if (Build.VERSION.SDK_INT >= 31) {
            try {
                result = js.schedule(new JobInfo.Builder(JOB_ID, service).setExpedited(true).build());
            } catch (RuntimeException e) {
                result = JobScheduler.RESULT_FAILURE;
            }
        }
        if (result != JobScheduler.RESULT_SUCCESS) {
            result = js.schedule(new JobInfo.Builder(JOB_ID, service).setOverrideDeadline(60_000).build());
        }
        if (result != JobScheduler.RESULT_SUCCESS) Log.w("MealReminder", "Could not schedule the check");
    }
}
