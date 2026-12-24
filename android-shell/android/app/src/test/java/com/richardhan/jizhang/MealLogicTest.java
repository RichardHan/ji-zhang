package com.richardhan.jizhang;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

// Fabricated coordinates (around Taoyuan) and records only.
public class MealLogicTest {
    private static final long M = MealLogic.MINUTE;
    private static final LocalDate TUE = LocalDate.of(2026, 12, 22);
    private static final double HOME_LAT = 24.9937, HOME_LON = 121.3010;
    private static final double SHOP_LAT = 24.9990, SHOP_LON = 121.3100;

    private static long at(LocalDate d, int h, int m) {
        return d.atStartOfDay(MealLogic.ZONE).plusHours(h).plusMinutes(m).toInstant().toEpochMilli();
    }

    private static MealLogic.Sample s(long t, double lat, double lon, float acc) {
        return new MealLogic.Sample(t, lat, lon, acc);
    }

    @Test
    public void alarmsOnlyInMealWindowsThenCheck() {
        assertEquals(at(TUE, 11, 0), MealLogic.nextAlarm(at(TUE, 8, 0)));
        assertEquals(at(TUE, 11, 15), MealLogic.nextAlarm(at(TUE, 11, 0)));
        assertEquals(at(TUE, 14, 30), MealLogic.nextAlarm(at(TUE, 14, 0)));
        assertEquals(at(TUE, 17, 0), MealLogic.nextAlarm(at(TUE, 14, 30)));
        assertEquals(at(TUE, 21, 0), MealLogic.nextAlarm(at(TUE, 20, 30)));
        assertEquals(at(TUE.plusDays(1), 11, 0), MealLogic.nextAlarm(at(TUE, 21, 0)));
        assertEquals(MealLogic.LUNCH, MealLogic.samplingMeal(at(TUE, 12, 0)));
        assertEquals(MealLogic.DINNER, MealLogic.samplingMeal(at(TUE, 20, 33)));
        assertEquals(-1, MealLogic.samplingMeal(at(TUE, 15, 0)));
    }

    @Test
    public void sparseSamplesBecomeStays() {
        List<MealLogic.Sample> samples = new ArrayList<>();
        samples.add(s(at(TUE, 11, 0), HOME_LAT, HOME_LON, 30)); // office/home
        samples.add(s(at(TUE, 11, 15), HOME_LAT + 0.0002, HOME_LON, 40));
        samples.add(s(at(TUE, 11, 30), HOME_LAT, HOME_LON + 0.0002, 35));
        samples.add(s(at(TUE, 12, 0), SHOP_LAT, SHOP_LON, 50)); // walked out to eat
        samples.add(s(at(TUE, 12, 20), SHOP_LAT + 0.0003, SHOP_LON, 60));
        samples.add(s(at(TUE, 12, 40), SHOP_LAT, SHOP_LON - 0.0002, 45));
        samples.add(s(at(TUE, 13, 0), HOME_LAT, HOME_LON, 30)); // one sample back: not a stay yet
        samples.add(s(at(TUE, 13, 15), 0, 0, 900)); // useless fix is ignored
        Collections.shuffle(samples);
        List<MealLogic.Stay> stays = MealLogic.stays(samples);
        assertEquals(2, stays.size());
        assertEquals(30, stays.get(0).minutes());
        assertEquals(at(TUE, 12, 0), stays.get(1).start);
        assertEquals(40, stays.get(1).minutes());
        assertTrue(MealLogic.distance(stays.get(1).lat, stays.get(1).lon, SHOP_LAT, SHOP_LON) < 40);
    }

    @Test
    public void shortOrSingleSamplesAreNotStays() {
        List<MealLogic.Sample> samples = new ArrayList<>();
        samples.add(s(at(TUE, 12, 0), SHOP_LAT, SHOP_LON, 30));
        samples.add(s(at(TUE, 12, 10), SHOP_LAT, SHOP_LON, 30));
        assertTrue(MealLogic.stays(samples).isEmpty());
        // A long gap (phone off) splits the stay.
        samples.clear();
        samples.add(s(at(TUE, 17, 0), SHOP_LAT, SHOP_LON, 30));
        samples.add(s(at(TUE, 18, 0), SHOP_LAT, SHOP_LON, 30));
        assertTrue(MealLogic.stays(samples).isEmpty());
    }

    @Test
    public void recordedMealsAreRecognised() {
        List<MealLogic.Entry> none = new ArrayList<>();
        List<Long> noPay = new ArrayList<>();
        assertFalse(MealLogic.recorded(none, noPay, TUE, MealLogic.LUNCH));

        List<MealLogic.Entry> byNote = Collections.singletonList(
                new MealLogic.Entry("2026-12-22", at(TUE, 22, 0), "", "其他", "午餐 牛肉麵"));
        assertTrue(MealLogic.recorded(byNote, noPay, TUE, MealLogic.LUNCH));
        assertFalse(MealLogic.recorded(byNote, noPay, TUE, MealLogic.DINNER));

        List<MealLogic.Entry> byTime = Collections.singletonList(
                new MealLogic.Entry("2026-12-22", 0, "12:35", "餐飲", "範例麵店"));
        assertTrue(MealLogic.recorded(byTime, noPay, TUE, MealLogic.LUNCH));
        assertFalse(MealLogic.recorded(byTime, noPay, TUE, MealLogic.DINNER));

        // Food record without a time: belongs to the meal it was written during or after.
        List<MealLogic.Entry> afterLunch = Collections.singletonList(
                new MealLogic.Entry("2026-12-22", at(TUE, 15, 10), "", "餐飲", "麵"));
        assertTrue(MealLogic.recorded(afterLunch, noPay, TUE, MealLogic.LUNCH));
        assertFalse(MealLogic.recorded(afterLunch, noPay, TUE, MealLogic.DINNER));
        List<MealLogic.Entry> nextMorning = Collections.singletonList(
                new MealLogic.Entry("2026-12-22", at(TUE.plusDays(1), 9, 0), "", "餐飲", "火鍋"));
        assertTrue(MealLogic.recorded(nextMorning, noPay, TUE, MealLogic.DINNER));
        // Another day or another category does not count.
        List<MealLogic.Entry> other = new ArrayList<>();
        other.add(new MealLogic.Entry("2026-12-21", at(TUE, 12, 30), "", "餐飲", "午餐"));
        other.add(new MealLogic.Entry("2026-12-22", at(TUE, 12, 30), "", "交通", "停車"));
        assertFalse(MealLogic.recorded(other, noPay, TUE, MealLogic.LUNCH));

        assertTrue(MealLogic.recorded(none, Collections.singletonList(at(TUE, 18, 40)), TUE, MealLogic.DINNER));
        assertFalse(MealLogic.recorded(none, Collections.singletonList(at(TUE, 16, 0)), TUE, MealLogic.DINNER));
    }

    @Test
    public void sameFreeDinnerTwoTuesdaysBecomesAWeeklyHabit() {
        List<MealLogic.Visit> visits = new ArrayList<>();
        List<MealLogic.Habit> habits = new ArrayList<>();
        visits.add(new MealLogic.Visit("2026-12-15", MealLogic.DINNER, HOME_LAT, HOME_LON, true));
        // One week alone teaches nothing.
        assertTrue(MealLogic.learn(visits, habits, LocalDate.of(2026, 12, 15), MealLogic.DINNER, 0).isEmpty());
        visits.add(new MealLogic.Visit("2026-12-22", MealLogic.DINNER, HOME_LAT + 0.0003, HOME_LON, true));
        List<MealLogic.Habit> learned = MealLogic.learn(visits, habits, TUE, MealLogic.DINNER, 0);
        assertEquals(1, learned.size());
        MealLogic.Habit h = learned.get(0);
        assertEquals(2, h.weekday);
        assertEquals("每週二晚餐", MealLogic.habitWhen(h));
        habits.add(h);
        assertNotNull(MealLogic.covering(habits, TUE.plusDays(7), MealLogic.DINNER, HOME_LAT, HOME_LON));
        // Not on Wednesday, not for lunch, not at the restaurant.
        assertNull(MealLogic.covering(habits, TUE.plusDays(8), MealLogic.DINNER, HOME_LAT, HOME_LON));
        assertNull(MealLogic.covering(habits, TUE, MealLogic.LUNCH, HOME_LAT, HOME_LON));
        assertNull(MealLogic.covering(habits, TUE, MealLogic.DINNER, SHOP_LAT, SHOP_LON));
        // Already covered: nothing new.
        assertTrue(MealLogic.learn(visits, habits, TUE, MealLogic.DINNER, 0).isEmpty());
    }

    @Test
    public void paidOrDifferentPlaceVisitsDoNotTeach() {
        List<MealLogic.Visit> visits = new ArrayList<>();
        visits.add(new MealLogic.Visit("2026-12-15", MealLogic.DINNER, SHOP_LAT, SHOP_LON, false));
        visits.add(new MealLogic.Visit("2026-12-22", MealLogic.DINNER, SHOP_LAT, SHOP_LON, true));
        assertTrue(MealLogic.learn(visits, new ArrayList<>(), TUE, MealLogic.DINNER, 0).isEmpty());
        visits.clear();
        visits.add(new MealLogic.Visit("2026-12-15", MealLogic.DINNER, SHOP_LAT, SHOP_LON, true));
        visits.add(new MealLogic.Visit("2026-12-22", MealLogic.DINNER, HOME_LAT, HOME_LON, true));
        assertTrue(MealLogic.learn(visits, new ArrayList<>(), TUE, MealLogic.DINNER, 0).isEmpty());
    }

    @Test
    public void threeFreeDaysInAWeekBecomeAnEverydayHabit() {
        List<MealLogic.Visit> visits = new ArrayList<>();
        visits.add(new MealLogic.Visit("2026-12-18", MealLogic.LUNCH, HOME_LAT, HOME_LON, true));
        visits.add(new MealLogic.Visit("2026-12-21", MealLogic.LUNCH, HOME_LAT, HOME_LON, true));
        visits.add(new MealLogic.Visit("2026-12-22", MealLogic.LUNCH, HOME_LAT, HOME_LON, true));
        List<MealLogic.Habit> learned = MealLogic.learn(visits, new ArrayList<>(), TUE, MealLogic.LUNCH, 0);
        assertEquals(1, learned.size());
        assertEquals(0, learned.get(0).weekday);
        assertEquals("每天午餐", MealLogic.habitWhen(learned.get(0)));
        assertNotNull(MealLogic.covering(learned, TUE.plusDays(3), MealLogic.LUNCH, HOME_LAT, HOME_LON));
    }

    @Test
    public void reminderTextNamesTimeAreaAndPlace() {
        MealLogic.Stay stay = new MealLogic.Stay(at(TUE, 12, 20), at(TUE, 13, 0), SHOP_LAT, SHOP_LON, 3);
        assertEquals("12:20 起你在中壢區待了 40 分鐘，是在「範例麵店」吃午餐嗎？",
                MealLogic.reminderText(stay, MealLogic.LUNCH, "中壢區", "範例麵店"));
        assertEquals("12:20 起你在同一個地方待了 40 分鐘，晚餐要補記嗎？",
                MealLogic.reminderText(stay, MealLogic.DINNER, "", null));
        assertEquals(at(TUE, 12, 0), MealLogic.parseInstant(java.time.Instant.ofEpochMilli(at(TUE, 12, 0)).toString()));
        assertEquals(0, MealLogic.parseInstant("not a date"));
    }
}
