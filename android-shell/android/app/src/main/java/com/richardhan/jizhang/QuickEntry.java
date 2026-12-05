package com.richardhan.jizhang;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;

/**
 * One entry path for the home-screen widget, launcher App Shortcuts and automation:
 * each opens {@code jizhang://add/<action>} on MainActivity. Capacitor's App plugin
 * forwards the URL to the web app ({@code appUrlOpen}), which routes it with Vue Router
 * and starts the camera or dictation in the foreground. Nothing here touches the
 * camera or microphone; a widget tap only opens the app.
 */
final class QuickEntry {
    static final String SCHEME = "jizhang";
    static final String HOST = "add";
    static final String PHOTO = "photo";
    static final String VOICE = "voice";
    static final String MANUAL = "manual";

    private QuickEntry() {}

    static boolean isAction(String action) {
        return PHOTO.equals(action) || VOICE.equals(action) || MANUAL.equals(action);
    }

    static String url(String action) {
        if (!isAction(action)) throw new IllegalArgumentException("Unknown quick entry action: " + action);
        return SCHEME + "://" + HOST + "/" + action;
    }

    /** The quick-entry action of a {@code jizhang://add/...} URL, or null for anything else. */
    static String actionOf(String url) {
        String prefix = SCHEME + "://" + HOST + "/";
        if (url == null || !url.startsWith(prefix)) return null;
        String action = url.substring(prefix.length());
        if (action.endsWith("/")) action = action.substring(0, action.length() - 1);
        return isAction(action) ? action : null;
    }

    static Intent intent(Context context, String action) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(url(action)))
                .setClass(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    static boolean isQuickEntry(Intent intent) {
        return intent != null && Intent.ACTION_VIEW.equals(intent.getAction())
                && intent.getData() != null && actionOf(intent.getData().toString()) != null;
    }
}
