package com.richardhan.jizhang;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ShareEntryTest {
    private static final String OWN = "com.richardhan.jizhang.fileprovider";

    @Test
    public void textMailAndImagesAreShares() {
        assertTrue(ShareEntry.isShare("android.intent.action.SEND", "text/plain"));
        assertTrue(ShareEntry.isShare("android.intent.action.SEND", "message/rfc822"));
        assertTrue(ShareEntry.isShare("android.intent.action.SEND", "image/png"));
        assertTrue(ShareEntry.isShare("android.intent.action.SEND", "image/jpeg"));
        assertTrue(ShareEntry.isShare("android.intent.action.SEND_MULTIPLE", "image/*"));
        assertTrue(ShareEntry.isShare("android.intent.action.SEND_MULTIPLE", "IMAGE/JPEG"));
    }

    @Test
    public void everythingElseIsNotAShare() {
        assertFalse(ShareEntry.isShare("android.intent.action.VIEW", "image/png"));
        assertFalse(ShareEntry.isShare("android.intent.action.SEND", "application/pdf"));
        assertFalse(ShareEntry.isShare("android.intent.action.SEND", null));
        // Several text shares are not supported; only images come in batches.
        assertFalse(ShareEntry.isShare("android.intent.action.SEND_MULTIPLE", "text/plain"));
        assertFalse(ShareEntry.isShare(null, "image/png"));
    }

    @Test
    public void onlyForeignContentUrisAreRead() {
        assertTrue(ShareEntry.isSafeStream("content", "com.google.android.apps.photos.contentprovider", OWN));
        assertTrue(ShareEntry.isSafeStream("content", "media", OWN));
        assertFalse(ShareEntry.isSafeStream("file", "", OWN));
        assertFalse(ShareEntry.isSafeStream("file", null, OWN));
        assertFalse(ShareEntry.isSafeStream("content", null, OWN));
        assertFalse(ShareEntry.isSafeStream("content", "", OWN));
        assertFalse(ShareEntry.isSafeStream("content", OWN, OWN));
        assertFalse(ShareEntry.isSafeStream("content", "evil@" + OWN, OWN));
        assertFalse(ShareEntry.isSafeStream("https", "example.com", OWN));
    }

    @Test
    public void previewShrinksLargeImagesAndNeverEnlarges() {
        assertEquals(1f, ShareEntry.previewScale(800, 600, 1600), 0f);
        assertEquals(1f, ShareEntry.previewScale(1600, 900, 1600), 0f);
        assertEquals(0.5f, ShareEntry.previewScale(3200, 1800, 1600), 0.0001f);
        assertEquals(0.4f, ShareEntry.previewScale(1080, 4000, 1600), 0.0001f);
        assertEquals(1f, ShareEntry.previewScale(0, 0, 1600), 0f);
    }

    @Test
    public void hashesAreLowerCaseHex() {
        assertEquals("00ff10", ShareEntry.hex(new byte[] {0, (byte) 0xff, 0x10}));
        assertEquals("", ShareEntry.hex(new byte[0]));
    }
}
