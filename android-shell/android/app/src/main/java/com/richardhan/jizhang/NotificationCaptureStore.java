package com.richardhan.jizhang;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Device-only storage for notification capture: the user's switch and allowlist, the queue
 * of captured notifications waiting for the web app (survives the app being killed), and
 * recently seen ids for de-duplication. Items leave the queue only when the web app
 * acknowledges them after staging them in the 待確認 list.
 */
final class NotificationCaptureStore {
    private static final String PREFS = "jizhang_notification_capture";
    private static final String ENABLED = "enabled";
    private static final String PACKAGES = "packages";
    private static final String QUEUE = "queue";
    private static final String SEEN = "seen";
    private static final String CONNECTED = "connected";
    private static final int MAX_SEEN = 500;

    interface Listener { void onCaptured(); }

    private static volatile Listener listener;

    private NotificationCaptureStore() {}

    static void setListener(Listener next) { listener = next; }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static synchronized boolean enabled(Context context) {
        return prefs(context).getBoolean(ENABLED, false);
    }

    static synchronized Set<String> packages(Context context) {
        return new HashSet<>(prefs(context).getStringSet(PACKAGES, new HashSet<>()));
    }

    static synchronized void setConfig(Context context, boolean enabled, Collection<String> packages) {
        Set<String> allowed = new HashSet<>();
        for (String id : packages) {
            if (id != null && !NotificationCapture.BLOCKED_PACKAGES.contains(id) && !id.equals(context.getPackageName())) {
                allowed.add(id);
            }
        }
        SharedPreferences.Editor editor = prefs(context).edit().putBoolean(ENABLED, enabled).putStringSet(PACKAGES, allowed);
        // Turning the feature off also discards anything captured but not yet reviewed.
        if (!enabled) editor.remove(QUEUE);
        editor.apply();
    }

    static synchronized void setConnected(Context context, boolean connected) {
        prefs(context).edit().putBoolean(CONNECTED, connected).apply();
    }

    static synchronized boolean connected(Context context) {
        return prefs(context).getBoolean(CONNECTED, false);
    }

    private static JSONArray array(SharedPreferences prefs, String key) {
        try {
            return new JSONArray(prefs.getString(key, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static JSONObject object(SharedPreferences prefs, String key) {
        try {
            return new JSONObject(prefs.getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** Queue one notification unless it was already seen. Returns true when queued. */
    static boolean offer(Context context, String packageName, String title, String text, long postedAt, long now) {
        boolean added;
        synchronized (NotificationCaptureStore.class) {
            SharedPreferences prefs = prefs(context);
            JSONObject seen = object(prefs, SEEN);
            prune(seen, now);
            String content = NotificationCapture.contentKey(packageName, title, text);
            String id = NotificationCapture.eventId(content, postedAt);
            Long lastContent = seen.has("c" + content) ? seen.optLong("c" + content) : null;
            added = !seen.has("e" + id) && !NotificationCapture.isRepeat(lastContent, now);
            try {
                seen.put("c" + content, now);
                seen.put("e" + id, now);
                JSONArray queue = array(prefs, QUEUE);
                if (added) {
                    queue.put(new JSONObject().put("id", id).put("packageName", packageName)
                            .put("title", title).put("text", text).put("postedAt", postedAt));
                }
                prefs.edit().putString(SEEN, seen.toString()).putString(QUEUE, trim(queue, now).toString()).apply();
            } catch (JSONException e) {
                return false;
            }
        }
        Listener current = listener;
        if (added && current != null) current.onCaptured();
        return added;
    }

    private static void prune(JSONObject seen, long now) {
        List<String> drop = new ArrayList<>();
        for (Iterator<String> keys = seen.keys(); keys.hasNext(); ) {
            String key = keys.next();
            long at = seen.optLong(key);
            long maxAge = key.startsWith("c") ? NotificationCapture.REPEAT_WINDOW_MS : NotificationCapture.MAX_AGE_MS;
            if (now - at >= maxAge || at > now) drop.add(key);
        }
        for (String key : drop) seen.remove(key);
        while (seen.length() > MAX_SEEN) {
            String oldest = null;
            long oldestAt = Long.MAX_VALUE;
            for (Iterator<String> keys = seen.keys(); keys.hasNext(); ) {
                String key = keys.next();
                if (seen.optLong(key) < oldestAt) { oldest = key; oldestAt = seen.optLong(key); }
            }
            seen.remove(oldest);
        }
    }

    private static JSONArray trim(JSONArray queue, long now) {
        JSONArray kept = new JSONArray();
        int start = Math.max(0, queue.length() - NotificationCapture.MAX_QUEUE);
        for (int i = start; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item != null && now - item.optLong("postedAt") < NotificationCapture.MAX_AGE_MS) kept.put(item);
        }
        return kept;
    }

    static synchronized JSONArray pending(Context context) {
        return trim(array(prefs(context), QUEUE), System.currentTimeMillis());
    }

    static synchronized void ack(Context context, Collection<String> ids) {
        SharedPreferences prefs = prefs(context);
        JSONArray queue = array(prefs, QUEUE);
        JSONArray kept = new JSONArray();
        for (int i = 0; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item != null && !ids.contains(item.optString("id"))) kept.put(item);
        }
        prefs.edit().putString(QUEUE, kept.toString()).apply();
    }
}
