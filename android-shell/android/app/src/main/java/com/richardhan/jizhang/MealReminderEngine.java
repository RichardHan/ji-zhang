package com.richardhan.jizhang;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * One wake-up of the missed-meal reminder (from {@link MealCheckJob}): take one location sample
 * inside a meal window, and once a window has closed, decide whether to remind. Runs on a
 * background thread; may block for up to a minute on location and the place lookup.
 */
final class MealReminderEngine {
    private static final String TAG = "MealReminder";
    private static final long LOCATE_TIMEOUT_MS = 30_000;

    private MealReminderEngine() {}

    static boolean hasLocation(Context c) {
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean hasBackground(Context c) {
        return Build.VERSION.SDK_INT < 29
                || ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static void run(Context c) {
        long now = System.currentTimeMillis();
        if (!MealReminderStore.enabled(c)) return;
        try {
            int meal = MealLogic.samplingMeal(now);
            if (meal >= 0 && hasLocation(c) && hasBackground(c)) {
                MealLogic.Sample s = locate(c);
                if (s != null) MealReminderStore.addSample(c, MealLogic.dateOf(now).toString(), meal, s);
                Log.i(TAG, s == null ? "No location this time" : "Sampled for " + MealLogic.MEAL_NAMES[meal]);
            }
            LocalDate today = MealLogic.dateOf(now);
            for (LocalDate d : new LocalDate[] { today.minusDays(1), today }) {
                for (int m = MealLogic.LUNCH; m <= MealLogic.DINNER; m++) {
                    long check = MealLogic.checkAt(d, m);
                    if (now >= check && now - check < 6 * 3600_000L && !MealReminderStore.checked(c, d.toString(), m)) {
                        evaluate(c, d, m, now);
                    }
                }
            }
            MealReminderStore.pruneSamples(c);
        } catch (RuntimeException e) {
            Log.w(TAG, "Check failed", e);
        }
    }

    // ---- location ----

    @SuppressWarnings("MissingPermission")
    static MealLogic.Sample locate(Context c) {
        LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return null;
        String provider = null;
        try {
            if (Build.VERSION.SDK_INT >= 31 && lm.hasProvider(LocationManager.FUSED_PROVIDER)
                    && lm.isProviderEnabled(LocationManager.FUSED_PROVIDER)) provider = LocationManager.FUSED_PROVIDER;
            else if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) provider = LocationManager.NETWORK_PROVIDER;
            else if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) provider = LocationManager.GPS_PROVIDER;
        } catch (RuntimeException ignored) {
            // provider queries can throw on unusual ROMs
        }
        Location fix = null;
        if (provider != null) {
            try {
                fix = Build.VERSION.SDK_INT >= 30 ? current(lm, provider) : single(lm, provider);
            } catch (SecurityException | IllegalArgumentException e) {
                Log.w(TAG, "Location request refused", e);
            }
        }
        if (fix == null) fix = lastKnown(lm);
        if (fix == null || !fix.hasAccuracy()) return null;
        return new MealLogic.Sample(System.currentTimeMillis(), fix.getLatitude(), fix.getLongitude(), fix.getAccuracy());
    }

    @SuppressWarnings("MissingPermission")
    private static Location current(LocationManager lm, String provider) {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<Location> out = new AtomicReference<>();
        CancellationSignal cancel = new CancellationSignal();
        java.util.concurrent.ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            lm.getCurrentLocation(provider, cancel, executor, location -> {
                out.set(location);
                done.countDown();
            });
            if (!done.await(LOCATE_TIMEOUT_MS, TimeUnit.MILLISECONDS)) cancel.cancel();
        } catch (InterruptedException e) {
            cancel.cancel();
            Thread.currentThread().interrupt();
        } finally {
            executor.shutdown();
        }
        return out.get();
    }

    @SuppressWarnings({ "MissingPermission", "deprecation" })
    private static Location single(LocationManager lm, String provider) {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<Location> out = new AtomicReference<>();
        HandlerThread thread = new HandlerThread("meal-locate");
        thread.start();
        LocationListener listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) {
                out.set(location);
                done.countDown();
            }
            @Override public void onStatusChanged(String p, int status, Bundle extras) {}
            @Override public void onProviderEnabled(String p) {}
            @Override public void onProviderDisabled(String p) { done.countDown(); }
        };
        try {
            lm.requestSingleUpdate(provider, listener, thread.getLooper());
            done.await(LOCATE_TIMEOUT_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            lm.removeUpdates(listener);
            thread.quitSafely();
        }
        return out.get();
    }

    @SuppressWarnings("MissingPermission")
    private static Location lastKnown(LocationManager lm) {
        Location best = null;
        for (String p : lm.getProviders(true)) {
            try {
                Location l = lm.getLastKnownLocation(p);
                if (l == null) continue;
                long age = (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1_000_000;
                if (age < 0 || age > 10 * 60_000) continue;
                if (best == null || l.getAccuracy() < best.getAccuracy()) best = l;
            } catch (SecurityException | IllegalArgumentException ignored) {
                // skip provider
            }
        }
        return best;
    }

    // ---- deciding ----

    static void evaluate(Context c, LocalDate date, int meal, long now) {
        String day = date.toString();
        // Marked first, so a crash below can never repeat the notification.
        MealReminderStore.markChecked(c, day, meal);
        List<MealLogic.Stay> stays = MealLogic.stays(MealReminderStore.samples(c, day, meal));
        if (stays.isEmpty()) return;
        Collections.sort(stays, (a, b) -> Long.compare(b.end - b.start, a.end - a.start));
        boolean recorded = MealLogic.recorded(MealReminderStore.entries(c), MealReminderStore.payments(c), date, meal);
        List<MealLogic.Habit> habits = MealReminderStore.habits(c);
        List<MealLogic.Visit> visits = MealReminderStore.visits(c);
        List<MealReminderStore.Record> records = new ArrayList<>();
        Map<MealReminderStore.Record, Boolean> looked = new HashMap<>();
        int lookups = 0;
        for (MealLogic.Stay s : stays) {
            MealReminderStore.Record r = new MealReminderStore.Record();
            r.id = UUID.randomUUID().toString();
            r.date = day;
            r.meal = meal;
            r.start = s.start;
            r.end = s.end;
            r.lat = s.lat;
            r.lon = s.lon;
            MealLogic.Habit h = MealLogic.covering(habits, date, meal, s.lat, s.lon);
            boolean known = false;
            if (h != null) {
                r.status = MealReminderStore.HABIT;
                r.area = h.area;
            } else {
                r.status = recorded ? MealReminderStore.RECORDED : MealReminderStore.OTHER;
                if (!recorded && lookups < 3) {
                    lookups++;
                    List<String> places = MealPlaces.restaurants(s.lat, s.lon);
                    known = places != null;
                    if (places != null) r.places = places;
                    r.area = MealPlaces.area(c, s.lat, s.lon);
                }
            }
            looked.put(r, known);
            // A stay counts towards a habit only when it looked free: nothing recorded and no restaurant there.
            boolean free = !recorded && (h != null || (known && r.places.isEmpty()));
            visits.add(new MealLogic.Visit(day, meal, s.lat, s.lon, free));
            records.add(r);
        }
        List<MealLogic.Habit> learned = MealLogic.learn(visits, habits, date, meal, now);
        for (MealLogic.Habit h : learned) {
            h.area = nearestArea(records, h);
            if (h.area.isEmpty()) h.area = MealPlaces.area(c, h.lat, h.lon);
            habits.add(h);
            Log.i(TAG, "Learned " + MealLogic.habitWhen(h));
        }
        MealReminderStore.saveVisits(c, visits);
        if (!learned.isEmpty()) {
            MealReminderStore.saveHabits(c, habits);
            MealNotifier.habitLearned(c, learned.get(0));
        }
        MealReminderStore.Record chosen = null;
        for (MealReminderStore.Record r : records) {
            if (!MealReminderStore.OTHER.equals(r.status)) continue;
            if (MealLogic.covering(habits, date, meal, r.lat, r.lon) != null) {
                r.status = MealReminderStore.HABIT;
                continue;
            }
            // Longest first already; a stay next to restaurants beats a longer one with none.
            if (chosen == null || (chosen.places.isEmpty() && !r.places.isEmpty())) chosen = r;
        }
        if (chosen != null) {
            chosen.status = MealReminderStore.REMINDED;
            Log.i(TAG, "Reminding about " + MealLogic.MEAL_NAMES[meal] + (Boolean.TRUE.equals(looked.get(chosen)) ? "" : " (no place lookup)"));
        }
        MealReminderStore.addRecords(c, records);
        if (chosen != null) MealNotifier.remind(c, chosen);
    }

    private static String nearestArea(List<MealReminderStore.Record> records, MealLogic.Habit h) {
        for (MealReminderStore.Record r : records) {
            if (!r.area.isEmpty() && MealLogic.distance(r.lat, r.lon, h.lat, h.lon) <= MealLogic.SAME_PLACE_METRES) return r.area;
        }
        return "";
    }

    // ---- answers ----

    /** 「不用記」 from the notification or the app: this stay cost nothing, which may teach a habit. */
    static void noExpense(Context c, String id) {
        MealReminderStore.Record r = MealReminderStore.record(c, id);
        MealNotifier.cancel(c, id);
        if (r == null) return;
        MealReminderStore.setStatus(c, id, MealReminderStore.DISMISSED);
        if (id.startsWith("demo-")) return;
        LocalDate date = LocalDate.parse(r.date);
        List<MealLogic.Visit> visits = MealReminderStore.visits(c);
        boolean found = false;
        for (MealLogic.Visit v : visits) {
            if (v.date.equals(r.date) && v.meal == r.meal && MealLogic.distance(v.lat, v.lon, r.lat, r.lon) <= MealLogic.SAME_PLACE_METRES) {
                v.free = true;
                found = true;
            }
        }
        if (!found) visits.add(new MealLogic.Visit(r.date, r.meal, r.lat, r.lon, true));
        MealReminderStore.saveVisits(c, visits);
        List<MealLogic.Habit> habits = MealReminderStore.habits(c);
        List<MealLogic.Habit> learned = MealLogic.learn(visits, habits, date, r.meal, System.currentTimeMillis());
        if (learned.isEmpty()) return;
        for (MealLogic.Habit h : learned) h.area = r.area;
        habits.addAll(learned);
        MealReminderStore.saveHabits(c, habits);
        MealNotifier.habitLearned(c, learned.get(0));
    }

    /** 補記 done in the app: the meal is in the book, and this stay was not free. */
    static void recorded(Context c, String id) {
        MealReminderStore.Record r = MealReminderStore.record(c, id);
        MealNotifier.cancel(c, id);
        if (r == null) return;
        MealReminderStore.setStatus(c, id, MealReminderStore.RECORDED);
        markNotFree(c, r.date, r.meal);
    }

    private static void markNotFree(Context c, String date, int meal) {
        List<MealLogic.Visit> visits = MealReminderStore.visits(c);
        for (MealLogic.Visit v : visits) if (v.date.equals(date) && v.meal == meal) v.free = false;
        MealReminderStore.saveVisits(c, visits);
    }

    /** After the app syncs records: clear reminders for meals that have since been recorded. */
    static void recheck(Context c) {
        List<MealLogic.Entry> entries = MealReminderStore.entries(c);
        List<Long> payments = MealReminderStore.payments(c);
        String oldest = LocalDate.now(MealLogic.ZONE).minusDays(7).toString();
        for (MealReminderStore.Record r : MealReminderStore.records(c)) {
            if (r.date.compareTo(oldest) < 0 || r.id.startsWith("demo-")) continue;
            if (!MealReminderStore.REMINDED.equals(r.status) && !MealReminderStore.OTHER.equals(r.status)) continue;
            if (!MealLogic.recorded(entries, payments, LocalDate.parse(r.date), r.meal)) continue;
            if (MealReminderStore.REMINDED.equals(r.status)) MealNotifier.cancel(c, r.id);
            MealReminderStore.setStatus(c, r.id, MealReminderStore.RECORDED);
            markNotFree(c, r.date, r.meal);
        }
    }

    /** A sample reminder for checking notifications and the 補記 flow; never used for habits. */
    static MealReminderStore.Record demo(Context c) {
        long now = System.currentTimeMillis();
        MealReminderStore.Record r = new MealReminderStore.Record();
        r.id = "demo-" + UUID.randomUUID();
        r.date = MealLogic.dateOf(now).toString();
        r.meal = MealLogic.dateOf(now).atStartOfDay(MealLogic.ZONE).plusHours(16).toInstant().toEpochMilli() > now
                ? MealLogic.LUNCH : MealLogic.DINNER;
        r.start = now - 40 * MealLogic.MINUTE;
        r.end = now - 5 * MealLogic.MINUTE;
        r.area = "測試地點";
        r.places.add("範例麵店");
        r.places.add("範例咖啡");
        r.status = MealReminderStore.REMINDED;
        List<MealReminderStore.Record> one = new ArrayList<>();
        one.add(r);
        MealReminderStore.addRecords(c, one);
        MealNotifier.remind(c, r);
        return r;
    }
}
