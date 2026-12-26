package com.richardhan.jizhang;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/** The two notifications of the missed-meal reminder: 「午餐還沒記帳」 and 「學到新習慣」. */
final class MealNotifier {
    static final String CHANNEL = "meal_reminder";
    private static final int HABIT_ID = 0x4d454131;

    private MealNotifier() {}

    static boolean allowed(Context c) {
        return NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    private static void channel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.meal_reminder_channel), NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription(c.getString(R.string.meal_reminder_channel_description));
        nm.createNotificationChannel(ch);
    }

    /** jizhang://meal/<id> opens the 補記 card for that stay; jizhang://meal/habits opens the habit list. */
    static PendingIntent open(Context c, String target, int request) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("jizhang://meal/" + target))
                .setClass(c, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, request, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static int idFor(String recordId) {
        return recordId.hashCode() & 0x3fffffff;
    }

    static void remind(Context c, MealReminderStore.Record r) {
        if (!allowed(c)) return;
        channel(c);
        String place = r.places.isEmpty() ? null : r.places.get(0);
        String text = MealLogic.reminderText(r.stay(), r.meal, r.area, place);
        int id = idFor(r.id);
        Intent dismiss = new Intent(c, MealActionReceiver.class)
                .setAction(MealActionReceiver.ACTION_NO_EXPENSE).putExtra(MealActionReceiver.EXTRA_ID, r.id);
        PendingIntent noExpense = PendingIntent.getBroadcast(c, id, dismiss, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_meal)
                .setContentTitle(MealLogic.reminderTitle(r.meal))
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(open(c, r.id, id))
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .addAction(0, c.getString(R.string.meal_reminder_add), open(c, r.id, id + 1))
                .addAction(0, c.getString(R.string.meal_reminder_no_expense), noExpense);
        try {
            NotificationManagerCompat.from(c).notify(id, b.build());
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS revoked between the check and the post.
        }
    }

    static void habitLearned(Context c, MealLogic.Habit h) {
        if (!allowed(c)) return;
        channel(c);
        String text = c.getString(R.string.meal_reminder_habit_text, MealLogic.habitLabel(h));
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_meal)
                .setContentTitle(c.getString(R.string.meal_reminder_habit_title))
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(open(c, "habits", HABIT_ID))
                .setAutoCancel(true);
        try {
            NotificationManagerCompat.from(c).notify(HABIT_ID, b.build());
        } catch (SecurityException ignored) {
            // see above
        }
    }

    static void cancel(Context c, String recordId) {
        NotificationManagerCompat.from(c).cancel(idFor(recordId));
    }
}
