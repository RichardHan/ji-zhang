package com.richardhan.jizhang;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Pure rules for the missed-meal reminder: when to sample, how sparse location samples become
 * stays, whether a meal was already recorded, and which visits become habits such as
 * 「每週二晚餐在家」. No Android classes, so it runs in plain JVM unit tests.
 */
final class MealLogic {
    static final ZoneId ZONE = ZoneId.of("Asia/Taipei");
    static final int LUNCH = 0;
    static final int DINNER = 1;
    static final String[] MEAL_NAMES = { "午餐", "晚餐" };
    /** Minutes after midnight (Taipei). */
    private static final int[] START = { 11 * 60, 17 * 60 };
    private static final int[] END = { 14 * 60, 20 * 60 + 30 };
    static final long MINUTE = 60_000L;
    static final long SAMPLE_EVERY = 15 * MINUTE;
    /** The meal is checked this long after its window closes, so a late manual entry still counts. */
    static final long CHECK_DELAY = 30 * MINUTE;
    static final long MIN_STAY = 20 * MINUTE;
    static final double SAME_PLACE_METRES = 150;
    private static final float MAX_ACCURACY = 250f;
    private static final long MAX_GAP = 40 * MINUTE;
    private static final String WEEKDAYS = "一二三四五六日";
    private static final Pattern HH_MM = Pattern.compile("^([01]?\\d|2[0-3]):([0-5]\\d)$");
    private static final String[][] MEAL_WORDS = {
        { "午餐", "中餐", "午飯", "中飯", "便當", "lunch" },
        { "晚餐", "晚飯", "dinner" },
    };

    private MealLogic() {}

    static final class Sample {
        final long time;
        final double lat;
        final double lon;
        final float accuracy;

        Sample(long time, double lat, double lon, float accuracy) {
            this.time = time;
            this.lat = lat;
            this.lon = lon;
            this.accuracy = accuracy;
        }
    }

    static final class Stay {
        final long start;
        final long end;
        final double lat;
        final double lon;
        final int samples;

        Stay(long start, long end, double lat, double lon, int samples) {
            this.start = start;
            this.end = end;
            this.lat = lat;
            this.lon = lon;
            this.samples = samples;
        }

        long minutes() {
            return (end - start) / MINUTE;
        }
    }

    /** One bookkeeping record from the sheet or the 待確認 list (amounts are never needed). */
    static final class Entry {
        final String date;
        /** Epoch ms when it was written, or 0 when unknown. */
        final long createdAt;
        final String time;
        final String category;
        final String note;

        Entry(String date, long createdAt, String time, String category, String note) {
            this.date = date == null ? "" : date;
            this.createdAt = createdAt;
            this.time = time == null ? "" : time.trim();
            this.category = category == null ? "" : category;
            this.note = note == null ? "" : note;
        }
    }

    /** A stay seen in a meal window. {@code free} means it looked like a meal that costs nothing. */
    static final class Visit {
        final String date;
        final int meal;
        final double lat;
        final double lon;
        boolean free;

        Visit(String date, int meal, double lat, double lon, boolean free) {
            this.date = date;
            this.meal = meal;
            this.lat = lat;
            this.lon = lon;
            this.free = free;
        }
    }

    static final class Habit {
        final String id;
        final int meal;
        /** ISO day of week 1 (Monday) .. 7, or 0 for every day. */
        final int weekday;
        final double lat;
        final double lon;
        String area;
        final long learnedAt;

        Habit(String id, int meal, int weekday, double lat, double lon, String area, long learnedAt) {
            this.id = id;
            this.meal = meal;
            this.weekday = weekday;
            this.lat = lat;
            this.lon = lon;
            this.area = area == null ? "" : area;
            this.learnedAt = learnedAt;
        }
    }

    static double distance(double lat1, double lon1, double lat2, double lon2) {
        double rad = Math.PI / 180;
        double dy = (lat2 - lat1) * rad;
        double dx = (lon2 - lon1) * rad;
        double h = Math.pow(Math.sin(dy / 2), 2)
                + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.pow(Math.sin(dx / 2), 2);
        return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
    }

    static LocalDate dateOf(long time) {
        return Instant.ofEpochMilli(time).atZone(ZONE).toLocalDate();
    }

    private static long at(LocalDate date, int minuteOfDay) {
        return date.atStartOfDay(ZONE).plusMinutes(minuteOfDay).toInstant().toEpochMilli();
    }

    static long windowStart(LocalDate date, int meal) {
        return at(date, START[meal]);
    }

    static long windowEnd(LocalDate date, int meal) {
        return at(date, END[meal]);
    }

    static long checkAt(LocalDate date, int meal) {
        return windowEnd(date, meal) + CHECK_DELAY;
    }

    /** The meal window (with five minutes' slack for late alarms) that {@code time} falls in, or -1. */
    static int samplingMeal(long time) {
        LocalDate date = dateOf(time);
        for (int meal = LUNCH; meal <= DINNER; meal++) {
            if (time >= windowStart(date, meal) && time <= windowEnd(date, meal) + 5 * MINUTE) return meal;
        }
        return -1;
    }

    /** The next alarm strictly after {@code now}: every 15 minutes inside a window, then its check time. */
    static long nextAlarm(long now) {
        LocalDate today = dateOf(now);
        for (int day = 0; day < 3; day++) {
            LocalDate date = today.plusDays(day);
            for (int meal = LUNCH; meal <= DINNER; meal++) {
                for (long t = windowStart(date, meal); t <= windowEnd(date, meal); t += SAMPLE_EVERY) {
                    if (t > now) return t;
                }
                long check = checkAt(date, meal);
                if (check > now) return check;
            }
        }
        return now + SAMPLE_EVERY;
    }

    private static double radius(float a, float b) {
        return Math.max(80, Math.min(200, a + b));
    }

    /** Sparse samples (about one every 15 minutes) grouped into stays of at least 20 minutes. */
    static List<Stay> stays(List<Sample> input) {
        List<Sample> samples = new ArrayList<>();
        for (Sample s : input) {
            if (s.accuracy > 0 && s.accuracy <= MAX_ACCURACY && Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180) samples.add(s);
        }
        Collections.sort(samples, (a, b) -> Long.compare(a.time, b.time));
        List<Stay> stays = new ArrayList<>();
        List<Sample> group = new ArrayList<>();
        double lat = 0, lon = 0;
        float acc = 0;
        for (Sample s : samples) {
            if (!group.isEmpty()) {
                Sample last = group.get(group.size() - 1);
                boolean near = distance(lat, lon, s.lat, s.lon) <= radius(acc, s.accuracy);
                if (!near || s.time - last.time > MAX_GAP) {
                    close(group, stays);
                    group = new ArrayList<>();
                }
            }
            group.add(s);
            // Centroid weighted towards the more accurate samples.
            double wSum = 0;
            lat = lon = 0;
            acc = Float.MAX_VALUE;
            for (Sample g : group) {
                double w = 1.0 / Math.max(10, g.accuracy);
                lat += g.lat * w;
                lon += g.lon * w;
                wSum += w;
                acc = Math.min(acc, g.accuracy);
            }
            lat /= wSum;
            lon /= wSum;
        }
        close(group, stays);
        return stays;
    }

    private static void close(List<Sample> group, List<Stay> out) {
        if (group.size() < 2) return;
        long start = group.get(0).time;
        long end = group.get(group.size() - 1).time;
        if (end - start < MIN_STAY) return;
        double lat = 0, lon = 0, wSum = 0;
        for (Sample g : group) {
            double w = 1.0 / Math.max(10, g.accuracy);
            lat += g.lat * w;
            lon += g.lon * w;
            wSum += w;
        }
        out.add(new Stay(start, end, lat / wSum, lon / wSum, group.size()));
    }

    private static boolean food(String category) {
        return category.contains("餐") || category.contains("食") || category.contains("飲");
    }

    private static boolean mentions(String note, int meal) {
        String lower = note.toLowerCase(Locale.ROOT);
        for (String word : MEAL_WORDS[meal]) if (lower.contains(word)) return true;
        return false;
    }

    /**
     * Whether the meal on {@code date} is already in the book: a record with a time in the window,
     * a note that names the meal, a food record without a time written during or after the window,
     * or a payment notification during the window.
     */
    static boolean recorded(List<Entry> entries, List<Long> payments, LocalDate date, int meal) {
        long start = windowStart(date, meal);
        long end = windowEnd(date, meal);
        String day = date.toString();
        for (Entry e : entries) {
            if (!day.equals(e.date)) continue;
            if (mentions(e.note, meal)) return true;
            java.util.regex.Matcher m = HH_MM.matcher(e.time);
            if (m.matches()) {
                long t = at(date, Integer.parseInt(m.group(1)) * 60 + Integer.parseInt(m.group(2)));
                if (t >= start - CHECK_DELAY && t <= end + CHECK_DELAY) return true;
                continue;
            }
            if (!food(e.category) || e.createdAt <= 0) continue;
            int written = e.createdAt < windowStart(date, LUNCH) ? -1
                    : e.createdAt < windowStart(date, DINNER) ? LUNCH : DINNER;
            if (written == meal) return true;
        }
        for (Long p : payments) {
            if (p != null && p >= start && p <= end + CHECK_DELAY) return true;
        }
        return false;
    }

    static boolean covers(Habit h, LocalDate date, int meal, double lat, double lon) {
        return h.meal == meal && (h.weekday == 0 || h.weekday == date.getDayOfWeek().getValue())
                && distance(h.lat, h.lon, lat, lon) <= SAME_PLACE_METRES;
    }

    static Habit covering(List<Habit> habits, LocalDate date, int meal, double lat, double lon) {
        for (Habit h : habits) if (covers(h, date, meal, lat, lon)) return h;
        return null;
    }

    /**
     * Habits implied by today's free visits for {@code meal}: the same place on the same weekday
     * last week (每週二晚餐), or on at least three different days in the last seven (每天).
     */
    static List<Habit> learn(List<Visit> visits, List<Habit> existing, LocalDate today, int meal, long now) {
        List<Habit> learned = new ArrayList<>();
        List<Habit> all = new ArrayList<>(existing);
        String day = today.toString();
        String lastWeek = today.minusDays(7).toString();
        for (Visit v : visits) {
            if (!v.free || v.meal != meal || !day.equals(v.date)) continue;
            Set<String> days = new HashSet<>();
            Visit previous = null;
            double lat = v.lat, lon = v.lon;
            int n = 1;
            for (Visit u : visits) {
                if (u == v || !u.free || u.meal != meal) continue;
                if (distance(u.lat, u.lon, v.lat, v.lon) > SAME_PLACE_METRES) continue;
                LocalDate d = LocalDate.parse(u.date);
                if (!d.isAfter(today) && d.isAfter(today.minusDays(7)) && !u.date.equals(day)) days.add(u.date);
                if (u.date.equals(lastWeek)) previous = u;
                if (u.date.equals(lastWeek) || days.contains(u.date)) {
                    lat += u.lat;
                    lon += u.lon;
                    n++;
                }
            }
            lat /= n;
            lon /= n;
            if (days.size() >= 2) {
                // Three different days this week (today included).
                if (findDaily(all, meal, v.lat, v.lon) == null) {
                    Habit h = new Habit(UUID.randomUUID().toString(), meal, 0, lat, lon, "", now);
                    learned.add(h);
                    all.add(h);
                }
            } else if (previous != null && covering(all, today, meal, v.lat, v.lon) == null) {
                Habit h = new Habit(UUID.randomUUID().toString(), meal, today.getDayOfWeek().getValue(), lat, lon, "", now);
                learned.add(h);
                all.add(h);
            }
        }
        return learned;
    }

    private static Habit findDaily(List<Habit> habits, int meal, double lat, double lon) {
        for (Habit h : habits) {
            if (h.meal == meal && h.weekday == 0 && distance(h.lat, h.lon, lat, lon) <= SAME_PLACE_METRES) return h;
        }
        return null;
    }

    static String habitWhen(Habit h) {
        String when = h.weekday == 0 ? "每天" : "每週" + WEEKDAYS.charAt(h.weekday - 1);
        return when + MEAL_NAMES[h.meal];
    }

    static String habitLabel(Habit h) {
        return habitWhen(h) + "在" + (h.area.isEmpty() ? "同一個地方" : h.area);
    }

    static String clock(long time) {
        return DateTimeFormatter.ofPattern("HH:mm").format(Instant.ofEpochMilli(time).atZone(ZONE));
    }

    static String reminderTitle(int meal) {
        return MEAL_NAMES[meal] + "還沒記帳";
    }

    /** e.g. 「12:20 起你在中山區待了 40 分鐘，是在「範例麵店」吃午餐嗎？」 */
    static String reminderText(Stay stay, int meal, String area, String place) {
        String where = area == null || area.isEmpty() ? "同一個地方" : area;
        String head = clock(stay.start) + " 起你在" + where + "待了 " + Math.max(20, stay.minutes()) + " 分鐘，";
        if (place != null && !place.isEmpty()) return head + "是在「" + place + "」吃" + MEAL_NAMES[meal] + "嗎？";
        return head + MEAL_NAMES[meal] + "要補記嗎？";
    }

    /** Epoch ms of an ISO-8601 timestamp (sheet createdAt), or 0. */
    static long parseInstant(String iso) {
        if (iso == null || iso.isEmpty()) return 0;
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (RuntimeException e) {
            try {
                return ZonedDateTime.parse(iso).toInstant().toEpochMilli();
            } catch (RuntimeException ignored) {
                return 0;
            }
        }
    }

    static boolean isTime(String value) {
        return value != null && HH_MM.matcher(value).matches();
    }
}
