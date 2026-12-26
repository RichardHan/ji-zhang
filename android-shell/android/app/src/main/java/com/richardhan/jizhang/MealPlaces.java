package com.richardhan.jizhang;

import android.content.Context;
import android.location.Address;
import android.location.Geocoder;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Names for a stay. Restaurants come from OpenStreetMap through the free Overpass API (one
 * query per reminder, well inside its fair-use limits); the district comes from Android's own
 * Geocoder. Only the stay's rounded coordinates (about 10 m) are sent; no key, no account.
 */
final class MealPlaces {
    private static final String OVERPASS = "https://overpass-api.de/api/interpreter";
    private static final String USER_AGENT = "ji-zhang-android/2.0 (personal bookkeeping app)";

    private MealPlaces() {}

    /** Restaurant names within about 70 m, nearest first; empty when none; null when the lookup failed. */
    static List<String> restaurants(double lat, double lon) {
        String la = String.format(Locale.ROOT, "%.4f", lat);
        String lo = String.format(Locale.ROOT, "%.4f", lon);
        String query = "[out:json][timeout:20];nwr(around:70," + la + "," + lo + ")"
                + "[amenity~\"^(restaurant|cafe|fast_food|food_court)$\"][name];out center tags 30;";
        HttpURLConnection http = null;
        try {
            http = (HttpURLConnection) new URL(OVERPASS).openConnection();
            http.setConnectTimeout(15000);
            http.setReadTimeout(25000);
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setUseCaches(false);
            http.setRequestProperty("User-Agent", USER_AGENT);
            http.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            byte[] body = ("data=" + URLEncoder.encode(query, "UTF-8")).getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = http.getOutputStream()) {
                out.write(body);
            }
            if (http.getResponseCode() != 200) return null;
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream in = http.getInputStream()) {
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) > 0 && buffer.size() < 2_000_000) buffer.write(chunk, 0, n);
            }
            JSONArray elements = new JSONObject(buffer.toString("UTF-8")).optJSONArray("elements");
            if (elements == null) return null;
            List<double[]> ranked = new ArrayList<>();
            List<String> names = new ArrayList<>();
            for (int i = 0; i < elements.length(); i++) {
                JSONObject e = elements.optJSONObject(i);
                if (e == null) continue;
                JSONObject tags = e.optJSONObject("tags");
                if (tags == null || "private".equals(tags.optString("access"))) continue;
                String name = first(tags.optString("name:zh-Hant"), tags.optString("name:zh"), tags.optString("name"));
                if (name.isEmpty()) continue;
                JSONObject center = e.optJSONObject("center");
                double elat = center != null ? center.optDouble("lat") : e.optDouble("lat");
                double elon = center != null ? center.optDouble("lon") : e.optDouble("lon");
                if (Double.isNaN(elat) || Double.isNaN(elon)) continue;
                ranked.add(new double[] { MealLogic.distance(lat, lon, elat, elon), names.size() });
                names.add(name);
            }
            Collections.sort(ranked, (a, b) -> Double.compare(a[0], b[0]));
            LinkedHashSet<String> out = new LinkedHashSet<>();
            for (double[] r : ranked) {
                out.add(names.get((int) r[1]));
                if (out.size() >= 5) break;
            }
            return new ArrayList<>(out);
        } catch (Exception e) {
            return null;
        } finally {
            if (http != null) http.disconnect();
        }
    }

    /** District such as 中山區, or "" when unknown. */
    @SuppressWarnings("deprecation")
    static String area(Context context, double lat, double lon) {
        try {
            if (!Geocoder.isPresent()) return "";
            List<Address> found = new Geocoder(context, Locale.TAIWAN).getFromLocation(lat, lon, 1);
            if (found == null || found.isEmpty()) return "";
            Address a = found.get(0);
            return first(a.getSubLocality(), a.getLocality(), a.getSubAdminArea());
        } catch (Exception e) {
            return "";
        }
    }

    private static String first(String... values) {
        for (String v : values) if (v != null && !v.trim().isEmpty()) return v.trim();
        return "";
    }
}
