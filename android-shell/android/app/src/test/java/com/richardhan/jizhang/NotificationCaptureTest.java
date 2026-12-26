package com.richardhan.jizhang;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

// Fabricated notification text only.
public class NotificationCaptureTest {
    private static final String SELF = "com.richardhan.jizhang";
    private static final Set<String> ALLOW = new HashSet<>(Arrays.asList(
            "com.jkos.app", "jp.naver.line.android", "com.google.android.apps.messaging", SELF));

    private static String reject(String pkg, String title, String text) {
        return NotificationCapture.rejection(true, pkg, ALLOW, SELF, title, "", text);
    }

    @Test
    public void allowlistedPaymentNotificationsAreKept() {
        assertNull(reject("com.jkos.app", "街口支付", "您已於「範例咖啡」付款 $95"));
        assertNull(reject("com.jkos.app", "付款成功", "付款金額 NT$1,280"));
        assertNull(reject("com.jkos.app", "退款", "已退款新臺幣499元"));
    }

    @Test
    public void offByDefaultAndOnlyAllowlistedApps() {
        assertEquals("disabled", NotificationCapture.rejection(false, "com.jkos.app", ALLOW, SELF, "街口支付", "", "付款 $95"));
        assertEquals("not-allowlisted", reject("com.pxpayplus.app", "全支付", "付款 NT$60"));
        assertEquals("not-allowlisted", reject(null, "全支付", "付款 NT$60"));
    }

    @Test
    public void chatSmsAndSelfAreNeverRead() {
        // Allowlisted by mistake, still blocked.
        assertEquals("not-allowlisted", reject("com.google.android.apps.messaging", "銀行", "消費 NT$100"));
        assertEquals("not-allowlisted", reject(SELF, "拾帳", "消費 NT$100"));
        assertTrue(NotificationCapture.BLOCKED_PACKAGES.contains("com.samsung.android.messaging"));
    }

    @Test
    public void lineIsOnlyReadForTheLinePaySender() {
        assertNull(reject("jp.naver.line.android", "LINE Pay", "付款完成 NT$120"));
        assertNull(NotificationCapture.rejection(true, "jp.naver.line.android", ALLOW, SELF, "某某", "LINE Pay", "付款完成 NT$120"));
        assertEquals("sender", reject("jp.naver.line.android", "朋友", "我先幫你付了 NT$120"));
    }

    @Test
    public void otpRedactedAndMoneylessNotificationsAreDropped() {
        assertEquals("sensitive", reject("com.jkos.app", "街口支付", "您的驗證碼為 000000，交易金額 NT$100"));
        assertEquals("sensitive", reject("com.jkos.app", "Bank", "Your OTP is 000000 for NT$100"));
        assertEquals("empty", reject("com.jkos.app", "街口支付", ""));
        assertEquals("no-money", reject("com.jkos.app", "街口支付", "週末限定活動開跑，快來看看"));
        assertEquals("no-money", reject("com.jkos.app", "街口支付", "Sensitive notification content hidden"));
    }

    @Test
    public void foreignSymbolsAndBareLabelledAmountsCountAsMoney() {
        // Google Wallet abroad prints only the local symbol; these used to be dropped as "no-money".
        for (String text : new String[] {"¥1,200，使用 Visa •••• 0000 付款", "JP¥1,200", "€12.50", "£5.20", "₩15,000",
                "฿250", "HK$88.00", "S$9.90", "消費1,200円", "消費 35.5 USD", "海外消費港幣 88", "付款金額：120", "付款金額 1,280"}) {
            assertNull(text, reject("com.jkos.app", "Wallet", NotificationCapture.normalize(text)));
        }
        // Fullwidth ￥ becomes ¥ after normalisation.
        assertNull(reject("com.jkos.app", "Wallet", NotificationCapture.normalize("￥１,２００")));
        // Card digits and plain words are still not money.
        assertEquals("no-money", reject("com.jkos.app", "街口支付", "使用 Visa 0000 綁定成功"));
        assertEquals("no-money", reject("com.jkos.app", "街口支付", "歐洲旅遊季開跑，快來看看"));
    }

    @Test
    public void textIsNormalisedAndCapped() {
        assertEquals("付款 NT$95\n範例咖啡", NotificationCapture.normalize("  付款\u3000ＮＴ＄９５ \n\n  範例咖啡  "));
        assertEquals("", NotificationCapture.normalize(null));
        StringBuilder longText = new StringBuilder();
        for (int i = 0; i < 1000; i++) longText.append('字');
        assertEquals(NotificationCapture.MAX_TEXT, NotificationCapture.normalize(longText).length());
    }

    @Test
    public void repostsWithinTheWindowAreOneNotification() {
        String key = NotificationCapture.contentKey("com.jkos.app", "街口支付", "付款 $95");
        assertEquals(64, key.length());
        assertEquals(key, NotificationCapture.contentKey("com.jkos.app", "街口支付", "付款 $95"));
        assertNotEquals(key, NotificationCapture.contentKey("com.jkos.app", "街口支付", "付款 $96"));
        long now = 1_765_000_000_000L;
        assertTrue(NotificationCapture.isRepeat(now - 60_000L, now));
        assertFalse(NotificationCapture.isRepeat(now - NotificationCapture.REPEAT_WINDOW_MS, now));
        assertFalse(NotificationCapture.isRepeat(null, now));
        // Same notification posted again within the same minute keeps its id.
        long posted = 1_765_000_020_000L;
        assertEquals(NotificationCapture.eventId(key, posted), NotificationCapture.eventId(key, posted + 10_000L));
        assertNotEquals(NotificationCapture.eventId(key, posted), NotificationCapture.eventId(key, posted + 120_000L));
    }
}
