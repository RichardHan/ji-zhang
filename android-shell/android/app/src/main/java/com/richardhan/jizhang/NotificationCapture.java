package com.richardhan.jizhang;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Pure rules for payment-notification capture (#11), kept free of Android APIs so they
 * are unit-tested on the JVM. The service only keeps notifications that pass every rule:
 * the feature is on, the app is on the user's allowlist and not a chat/SMS/mail app, the
 * sender matches (LINE mixes chats with LINE Pay), the text mentions money, and it does
 * not look like a one-time password. Everything else is never stored.
 */
final class NotificationCapture {
    /** Never read, even if the user adds them by hand. Mirrors app/src/notification.ts. */
    static final Set<String> BLOCKED_PACKAGES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "com.google.android.apps.messaging", "com.samsung.android.messaging", "com.android.mms",
            "com.whatsapp", "org.telegram.messenger", "com.facebook.orca", "com.facebook.katana",
            "com.instagram.android", "com.discord", "com.tencent.mm", "com.microsoft.teams",
            "com.Slack", "com.google.android.gm", "com.samsung.android.email.provider",
            "com.microsoft.office.outlook", "com.android.dialer", "com.google.android.dialer",
            "com.samsung.android.dialer")));

    /** Apps that also carry chats: only notifications whose title names the payment sender. */
    static final Map<String, String> SENDER_HINTS = Collections.singletonMap("jp.naver.line.android", "LINE Pay");

    /** The same text re-posted (updated, re-alerted) within this window is one notification. */
    static final long REPEAT_WINDOW_MS = 10 * 60 * 1000L;
    /** Unclaimed captures and seen-notification ids are kept this long. */
    static final long MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000;
    static final int MAX_QUEUE = 50;
    static final int MAX_TEXT = 600;

    private static final Pattern OTP = Pattern.compile(
            "驗證碼|認證碼|動態密碼|一次性密碼|交易密碼|安全碼|\\bOTP\\b|verification code|passcode|one[- ]time (?:password|code)",
            Pattern.CASE_INSENSITIVE);
    /** Mirrors the currencies app/src/notification.ts reads (codes, $ variants, symbols, Chinese names). */
    private static final String CURRENCY = "USD|JPY|EUR|HKD|KRW|CNY|GBP|SGD|THB|AUD|CAD|NZD|MYR|VND|PHP|MOP|CHF|RMB"
            + "|円|日[幣圓元]|美[元金]|歐元|港[幣元]|韓[元圜]|人民幣|英鎊|新加坡幣|泰銖";
    private static final Pattern MONEY = Pattern.compile(
            "(?:NT\\$|NTD|TWD|新[臺台]幣|[臺台]幣|[A-Z]{0,3}\\$|[A-Z]{2}¥|[¥€£₩฿₫]|" + CURRENCY + ")\\s*\\d"
                    + "|\\d\\s*(?:元|NTD|TWD|" + CURRENCY + ")"
                    + "|[零一二兩三四五六七八九十百千萬]+\\s*元"
                    // "付款金額：120" from wallets that never print a currency.
                    + "|金額\\s*[:：]?\\s*\\d",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern SPACE = Pattern.compile("[\\t\\x0B\\f\\r ]+");

    private NotificationCapture() {}

    static boolean packageAllowed(String packageName, Set<String> allowlist, String self) {
        return packageName != null && allowlist != null && allowlist.contains(packageName)
                && !BLOCKED_PACKAGES.contains(packageName) && !packageName.equals(self);
    }

    static boolean senderAllowed(String packageName, String title, String conversationTitle) {
        String hint = SENDER_HINTS.get(packageName);
        if (hint == null) return true;
        String needle = hint.toLowerCase(Locale.ROOT);
        return (title != null && title.toLowerCase(Locale.ROOT).contains(needle))
                || (conversationTitle != null && conversationTitle.toLowerCase(Locale.ROOT).contains(needle));
    }

    static boolean looksSensitive(String text) {
        return text != null && OTP.matcher(text).find();
    }

    static boolean mentionsMoney(String text) {
        return text != null && MONEY.matcher(text).find();
    }

    /** NFKC, single spaces, trimmed lines, capped length; null/blank becomes "". */
    static String normalize(CharSequence value) {
        if (value == null) return "";
        String text = Normalizer.normalize(value.toString(), Normalizer.Form.NFKC);
        StringBuilder out = new StringBuilder();
        for (String line : text.split("\\n")) {
            String clean = SPACE.matcher(line).replaceAll(" ").trim();
            if (clean.isEmpty()) continue;
            if (out.length() > 0) out.append('\n');
            out.append(clean);
        }
        return out.length() > MAX_TEXT ? out.substring(0, MAX_TEXT) : out.toString();
    }

    /** Whether a normalised notification may be stored. Reasons are for logs only. */
    static String rejection(boolean enabled, String packageName, Set<String> allowlist, String self,
                            String title, String conversationTitle, String text) {
        if (!enabled) return "disabled";
        if (!packageAllowed(packageName, allowlist, self)) return "not-allowlisted";
        if (!senderAllowed(packageName, title, conversationTitle)) return "sender";
        if (text == null || text.isEmpty()) return "empty";
        String whole = title + "\n" + text;
        if (looksSensitive(whole)) return "sensitive";
        if (!mentionsMoney(whole)) return "no-money";
        return null;
    }

    static String contentKey(String packageName, String title, String text) {
        return sha256(packageName + "\n" + title + "\n" + text);
    }

    /** Stable id for one posted notification: content plus the minute Android posted it. */
    static String eventId(String contentKey, long postedAt) {
        return sha256(contentKey + "\n" + (postedAt / 60_000L));
    }

    static boolean isRepeat(Long lastSeen, long now) {
        return lastSeen != null && now - lastSeen >= 0 && now - lastSeen < REPEAT_WINDOW_MS;
    }

    static String sha256(String value) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) hex.append(String.format(Locale.ROOT, "%02x", b));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
