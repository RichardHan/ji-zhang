package com.richardhan.jizhang;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Runs one {@link MealReminderEngine#run} off the main thread. */
public class MealCheckJob extends JobService {
    private Thread worker;

    @Override
    public boolean onStartJob(JobParameters params) {
        worker = new Thread(() -> {
            try {
                MealReminderEngine.run(getApplicationContext());
            } finally {
                MealAlarms.schedule(getApplicationContext());
                jobFinished(params, false);
            }
        }, "meal-check");
        worker.start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        if (worker != null) worker.interrupt();
        return false;
    }
}
