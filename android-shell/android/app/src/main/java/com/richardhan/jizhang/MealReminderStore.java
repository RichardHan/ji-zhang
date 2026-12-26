package com.richardhan.jizhang;

import android.content.Context;
import android.content.SharedPreferences;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Everything the missed-meal reminder keeps, on this phone only (SharedPreferences, never
 * synced or sent): today's location samples, recent stays, learned habits, the dates/times
 * of recent records synced from the app, and the times of captured payment notifications.
 * Location samples are dropped after two days; visits used for habits after five weeks.
 */
final class MealReminderStore {
    private static final String PREFS = "meal_reminder";
    private static final Object LOCK = new Object();

    static final String REMINDED = "reminded";
    static final String RECORDED = "recorded";
    static final String DISMISSED = "dismissed";
    static final String HABIT = "habit";
    static final String OTHER = "other";

    private MealReminderStore() {}

    /** A stay the reminder looked at, for the notification and the app's 最近偵測 list. */
    static final class Record {
        String id;
        String date;
        int meal;
        long start;
        long end;
        double lat;
        double lon;
        String area = "";
        List<String> places = new ArrayList<>();
        String status = OTHER;

        JSONObject toJson() throws JSONException {
            JSONArray p = new JSONArray();
            for (String s : places) p.put(s);
            return new JSONObject().put("id", id).put("d", date).put("m", meal).put("s", start).put("e", end)
                    .put("lat", lat).put("lon", lon).put("area", area).put("places", p).put("status", status);
        }

        static Record fromJson(JSONObject o) {
            Record r = new Record();
            r.id = o.optString("id");
            r.date = o.optString("d");
            r.meal = o.optInt("m");
            r.start = o.optLong("s");
            r.end = o.optLong("e");
            r.lat = o.optDouble("lat");
            r.lon = o.optDouble("lon");
            r.area = o.optString("area");
            JSONArray p = o.optJSONArray("places");
            if (p != null) for (int i = 0; i < p.length(); i++) r.places.add(p.optString(i));
            r.status = o.optString("status", OTHER);
            return r;
        }

        MealLogic.Stay stay() {
            return new MealLogic.Stay(start, end, lat, lon, 2);
        }
    }

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONArray array(Context c, String key) {
        try {
            return new JSONArray(prefs(c).getString(key, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static void put(Context c, String key, JSONArray value) {
        prefs(c).edit().putString(key, value.toString()).apply();
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", false);
    }

    static void setEnabled(Context c, boolean on) {
        synchronized (LOCK) {
            SharedPreferences.Editor e = prefs(c).edit().putBoolean("enabled", on);
            // Turning it off forgets location samples and synced records right away; habits stay until deleted.
            if (!on) e.remove("samples").remove("entries").remove("payments");
            e.apply();
        }
    }

    // ---- samples ----

    static void addSample(Context c, String date, int meal, MealLogic.Sample s) {
        synchronized (LOCK) {
            JSONArray a = array(c, "samples");
            try {
                a.put(new JSONObject().put("d", date).put("m", meal).put("t", s.time)
                        .put("lat", s.lat).put("lon", s.lon).put("a", (double) s.accuracy));
            } catch (JSONException ignored) {
                return;
            }
            put(c, "samples", a);
        }
    }

    static List<MealLogic.Sample> samples(Context c, String date, int meal) {
        synchronized (LOCK) {
            List<MealLogic.Sample> out = new ArrayList<>();
            JSONArray a = array(c, "samples");
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null || !date.equals(o.optString("d")) || o.optInt("m") != meal) continue;
                out.add(new MealLogic.Sample(o.optLong("t"), o.optDouble("lat"), o.optDouble("lon"), (float) o.optDouble("a")));
            }
            return out;
        }
    }

    // ---- checked windows ----

    static boolean checked(Context c, String date, int meal) {
        synchronized (LOCK) {
            return prefs(c).getStringSet("checked", new HashSet<>()).contains(date + "|" + meal);
        }
    }

    static void markChecked(Context c, String date, int meal) {
        synchronized (LOCK) {
            Set<String> set = new HashSet<>(prefs(c).getStringSet("checked", new HashSet<>()));
            set.add(date + "|" + meal);
            String oldest = LocalDate.now(MealLogic.ZONE).minusDays(3).toString();
            set.removeIf(k -> k.compareTo(oldest) < 0);
            prefs(c).edit().putStringSet("checked", set).apply();
        }
    }

    // ---- visits ----

    static List<MealLogic.Visit> visits(Context c) {
        synchronized (LOCK) {
            List<MealLogic.Visit> out = new ArrayList<>();
            JSONArray a = array(c, "visits");
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null) out.add(new MealLogic.Visit(o.optString("d"), o.optInt("m"), o.optDouble("lat"), o.optDouble("lon"), o.optBoolean("f")));
            }
            return out;
        }
    }

    static void saveVisits(Context c, List<MealLogic.Visit> visits) {
        synchronized (LOCK) {
            String oldest = LocalDate.now(MealLogic.ZONE).minusDays(35).toString();
            JSONArray a = new JSONArray();
            for (MealLogic.Visit v : visits) {
                if (v.date.compareTo(oldest) < 0) continue;
                try {
                    a.put(new JSONObject().put("d", v.date).put("m", v.meal).put("lat", v.lat).put("lon", v.lon).put("f", v.free));
                } catch (JSONException ignored) {
                    // skip
                }
            }
            put(c, "visits", a);
        }
    }

    // ---- habits ----

    static List<MealLogic.Habit> habits(Context c) {
        synchronized (LOCK) {
            List<MealLogic.Habit> out = new ArrayList<>();
            JSONArray a = array(c, "habits");
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null) out.add(new MealLogic.Habit(o.optString("id"), o.optInt("m"), o.optInt("w"),
                        o.optDouble("lat"), o.optDouble("lon"), o.optString("area"), o.optLong("at")));
            }
            return out;
        }
    }

    static void saveHabits(Context c, List<MealLogic.Habit> habits) {
        synchronized (LOCK) {
            JSONArray a = new JSONArray();
            for (MealLogic.Habit h : habits) {
                try {
                    a.put(new JSONObject().put("id", h.id).put("m", h.meal).put("w", h.weekday)
                            .put("lat", h.lat).put("lon", h.lon).put("area", h.area).put("at", h.learnedAt));
                } catch (JSONException ignored) {
                    // skip
                }
            }
            put(c, "habits", a);
        }
    }

    /**
     * Deleting a habit also forgets the free visits it was learned from, so the same two weeks
     * don't bring it straight back; it is learned again only from new visits.
     */
    static boolean deleteHabit(Context c, String id) {
        synchronized (LOCK) {
            List<MealLogic.Habit> habits = habits(c);
            MealLogic.Habit gone = null;
            for (MealLogic.Habit h : habits) if (h.id.equals(id)) gone = h;
            if (gone == null) return false;
            habits.remove(gone);
            saveHabits(c, habits);
            List<MealLogic.Visit> visits = visits(c);
            for (MealLogic.Visit v : visits) {
                if (v.meal == gone.meal && MealLogic.distance(v.lat, v.lon, gone.lat, gone.lon) <= MealLogic.SAME_PLACE_METRES) v.free = false;
            }
            saveVisits(c, visits);
            return true;
        }
    }

    // ---- records ----

    static List<Record> records(Context c) {
        synchronized (LOCK) {
            List<Record> out = new ArrayList<>();
            JSONArray a = array(c, "records");
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null) out.add(Record.fromJson(o));
            }
            return out;
        }
    }

    static Record record(Context c, String id) {
        for (Record r : records(c)) if (r.id.equals(id)) return r;
        return null;
    }

    static void saveRecords(Context c, List<Record> records) {
        synchronized (LOCK) {
            String oldest = LocalDate.now(MealLogic.ZONE).minusDays(14).toString();
            JSONArray a = new JSONArray();
            for (Record r : records) {
                if (r.date.compareTo(oldest) < 0) continue;
                try {
                    a.put(r.toJson());
                } catch (JSONException ignored) {
                    // skip
                }
            }
            put(c, "records", a);
        }
    }

    static void addRecords(Context c, List<Record> added) {
        synchronized (LOCK) {
            List<Record> all = records(c);
            all.addAll(added);
            saveRecords(c, all);
        }
    }

    static void setStatus(Context c, String id, String status) {
        synchronized (LOCK) {
            List<Record> all = records(c);
            for (Record r : all) if (r.id.equals(id)) r.status = status;
            saveRecords(c, all);
        }
    }

    // ---- records synced from the app ----

    /**
     * Replaces the synced records. Entries without a createdAt (e.g. 待確認 drafts) keep the time
     * this phone first saw them, so a food draft still belongs to the meal it was added after.
     */
    static void syncEntries(Context c, JSONArray input, long now) {
        synchronized (LOCK) {
            JSONArray old = array(c, "entries");
            Map<String, Long> seen = new HashMap<>();
            for (int i = 0; i < old.length(); i++) {
                JSONObject o = old.optJSONObject(i);
                if (o != null) seen.put(o.optString("k"), o.optLong("c"));
            }
            String oldest = LocalDate.now(MealLogic.ZONE).minusDays(8).toString();
            JSONArray out = new JSONArray();
            for (int i = 0; i < input.length() && out.length() < 2000; i++) {
                JSONObject o = input.optJSONObject(i);
                if (o == null) continue;
                String date = o.optString("date");
                if (date.compareTo(oldest) < 0) continue;
                String time = o.optString("time");
                String category = o.optString("category");
                String note = o.optString("note");
                long created = MealLogic.parseInstant(o.optString("createdAt"));
                String key = date + "|" + time + "|" + category + "|" + note;
                if (created <= 0) created = seen.containsKey(key) ? seen.get(key) : now;
                try {
                    out.put(new JSONObject().put("k", key).put("d", date).put("c", created)
                            .put("t", MealLogic.isTime(time) ? time : "").put("cat", category).put("n", note));
                } catch (JSONException ignored) {
                    // skip
                }
            }
            put(c, "entries", out);
        }
    }

    static List<MealLogic.Entry> entries(Context c) {
        synchronized (LOCK) {
            List<MealLogic.Entry> out = new ArrayList<>();
            JSONArray a = array(c, "entries");
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null) out.add(new MealLogic.Entry(o.optString("d"), o.optLong("c"), o.optString("t"), o.optString("cat"), o.optString("n")));
            }
            return out;
        }
    }

    // ---- payment notifications ----

    /** Called by {@link NotificationCaptureService} for each newly queued payment notification. */
    static void notePayment(Context c, long postedAt) {
        synchronized (LOCK) {
            if (!enabled(c)) return;
            JSONArray a = array(c, "payments");
            JSONArray out = new JSONArray();
            long oldest = System.currentTimeMillis() - 3 * 24 * 3600_000L;
            for (int i = 0; i < a.length(); i++) if (a.optLong(i) >= oldest) out.put(a.optLong(i));
            out.put(postedAt);
            put(c, "payments", out);
        }
    }

    static List<Long> payments(Context c) {
        synchronized (LOCK) {
            List<Long> out = new ArrayList<>();
            JSONArray a = array(c, "payments");
            for (int i = 0; i < a.length(); i++) out.add(a.optLong(i));
            return out;
        }
    }

    static void pruneSamples(Context c) {
        synchronized (LOCK) {
            String oldest = LocalDate.now(MealLogic.ZONE).minusDays(1).toString();
            JSONArray a = array(c, "samples");
            JSONArray out = new JSONArray();
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null && o.optString("d").compareTo(oldest) >= 0) out.put(o);
            }
            put(c, "samples", out);
        }
    }
}
