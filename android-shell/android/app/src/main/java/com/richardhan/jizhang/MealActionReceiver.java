package com.richardhan.jizhang;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The 「不用記」 button on a missed-meal notification. */
public class MealActionReceiver extends BroadcastReceiver {
    static final String ACTION_NO_EXPENSE = "com.richardhan.jizhang.MEAL_NO_EXPENSE";
    static final String EXTRA_ID = "id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_NO_EXPENSE.equals(intent.getAction())) return;
        String id = intent.getStringExtra(EXTRA_ID);
        if (id == null) return;
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                MealReminderEngine.noExpense(context.getApplicationContext(), id);
            } finally {
                pending.finish();
            }
        }, "meal-no-expense").start();
    }
}
