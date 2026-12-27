package com.richardhan.jizhang;

import android.content.Intent;
import java.util.Locale;

/**
 * Android share sheet entry (#13): ACTION_SEND / ACTION_SEND_MULTIPLE of text, .eml and images
 * to MainActivity. The pure checks live here so they can be unit tested; ReceiptPhotoPlugin
 * does the copying and OCR and forwards the result to the web app, which never saves anything
 * without the user confirming it in 待確認.
 */
final class ShareEntry {
    /** One share reads at most this many images; the rest are reported as skipped. */
    static final int MAX_IMAGES = 8;
    /** Largest single image copied out of the sender's content provider. */
    static final long MAX_IMAGE_BYTES = 20L * 1024 * 1024;
    /** Longest side of the preview sent to the web app (OCR still runs on the 2400 px bitmap). */
    static final int PREVIEW_MAX_SIDE = 1600;

    /** Pending originals this young are never pruned (a shared screenshot not staged yet). */
    static final long PENDING_GRACE_MS = 10L * 60 * 1000;

    private ShareEntry() {}

    /** Lower-case hex, as the web app expects for screenshot hashes. */
    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return out.toString();
    }

    static boolean isShareAction(String action) {
        return Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action);
    }

    static boolean isImageType(String type) {
        return type != null && type.toLowerCase(Locale.ROOT).startsWith("image/");
    }

    static boolean isTextType(String type) {
        return "text/plain".equals(type) || "message/rfc822".equals(type);
    }

    /** True for a share this app handles: text or .eml (single), images (single or several). */
    static boolean isShare(String action, String type) {
        if (Intent.ACTION_SEND.equals(action)) return isTextType(type) || isImageType(type);
        return Intent.ACTION_SEND_MULTIPLE.equals(action) && isImageType(type);
    }

    static boolean isShare(Intent intent) {
        return intent != null && isShare(intent.getAction(), intent.getType());
    }

    /**
     * A shared stream must be a content:// URI of another app. Our own FileProvider is refused
     * (a crafted share must not make us read our private files), and so is an authority with
     * user info such as {@code content://evil@com.richardhan.jizhang.fileprovider/...}.
     */
    static boolean isSafeStream(String scheme, String authority, String ownFileProviderAuthority) {
        return "content".equals(scheme) && authority != null && !authority.isEmpty()
                && !authority.contains("@") && !authority.equals(ownFileProviderAuthority);
    }

    /** Scale factor that fits {@code width x height} inside {@code maxSide}; never enlarges. */
    static float previewScale(int width, int height, int maxSide) {
        int longest = Math.max(width, height);
        return longest <= maxSide || longest <= 0 ? 1f : (float) maxSide / longest;
    }
}
