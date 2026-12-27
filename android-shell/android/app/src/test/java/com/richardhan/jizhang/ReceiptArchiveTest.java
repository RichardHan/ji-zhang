package com.richardhan.jizhang;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ReceiptArchiveTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private static InputStream bytes(int n) {
        return new ByteArrayInputStream(new byte[n]);
    }

    @Test
    public void namesMustBePlainIds() {
        assertTrue(ReceiptArchive.isSafeName("0123abcd"));
        assertTrue(ReceiptArchive.isSafeName("a1b2-c3_d4"));
        assertFalse(ReceiptArchive.isSafeName(""));
        assertFalse(ReceiptArchive.isSafeName(null));
        assertFalse(ReceiptArchive.isSafeName("../x"));
        assertFalse(ReceiptArchive.isSafeName("a/b"));
        assertFalse(ReceiptArchive.isSafeName("a.jpg"));
    }

    @Test
    public void pendingPhotoMovesToRecordOnKeep() throws IOException {
        ReceiptArchive archive = new ReceiptArchive(tmp.getRoot());
        byte[] photo = {1, 2, 3, 4};
        assertTrue(archive.savePending("tok1", new ByteArrayInputStream(photo)));
        assertEquals(Collections.singletonList("tok1"), archive.pendingTokens());
        assertTrue(archive.keep("tok1", "batch1"));
        assertTrue(archive.pendingTokens().isEmpty());
        assertEquals(Collections.singletonList("batch1"), archive.keptIds());
        assertTrue(Arrays.equals(photo, Files.readAllBytes(archive.keptFile("batch1").toPath())));
        // Retried confirmation: the record already has its photo.
        assertTrue(archive.keep("tok1", "batch1"));
    }

    @Test
    public void keepWithoutPendingPhotoReportsNoPhoto() {
        ReceiptArchive archive = new ReceiptArchive(tmp.getRoot());
        assertFalse(archive.keep("missing", "batch1"));
        assertFalse(archive.keep("../tok", "batch1"));
    }

    @Test
    public void emptyOrTooLargePhotosAreNotKept() {
        ReceiptArchive archive = new ReceiptArchive(tmp.getRoot());
        assertFalse(archive.savePending("empty", bytes(0)));
        InputStream huge = new InputStream() {
            long left = ReceiptArchive.MAX_ORIGINAL_BYTES + 1;
            @Override public int read() { return left-- > 0 ? 0 : -1; }
            @Override public int read(byte[] b, int off, int len) {
                if (left <= 0) return -1;
                int n = (int) Math.min(len, left);
                left -= n;
                return n;
            }
        };
        assertFalse(archive.savePending("huge", huge));
        File[] left = archive.pendingDir().listFiles();
        assertEquals(0, left == null ? 0 : left.length);
    }

    @Test
    public void discardDeleteAndPrune() {
        ReceiptArchive archive = new ReceiptArchive(tmp.getRoot());
        assertTrue(archive.savePending("a", bytes(5)));
        assertTrue(archive.savePending("b", bytes(5)));
        assertTrue(archive.savePending("c", bytes(5)));
        assertTrue(archive.discard("a"));
        assertEquals(1, archive.prune(Collections.singletonList("b")));
        assertEquals(Collections.singletonList("b"), archive.pendingTokens());
        assertTrue(archive.keep("b", "batch9"));
        assertTrue(archive.delete("batch9"));
        assertTrue(archive.keptIds().isEmpty());
        assertFalse(archive.delete("../batch9"));
    }

    @Test
    public void pruneLeavesFreshSharedScreenshotsAlone() throws IOException {
        ReceiptArchive archive = new ReceiptArchive(tmp.newFolder());
        assertTrue(archive.savePending("old", bytes(5)));
        assertTrue(archive.savePending("fresh", bytes(5)));
        long now = System.currentTimeMillis();
        assertTrue(archive.pendingFile("old").setLastModified(now - 11L * 60 * 1000));
        assertEquals(1, archive.prune(Collections.<String>emptyList(), ShareEntry.PENDING_GRACE_MS, now));
        assertEquals(Collections.singletonList("fresh"), archive.pendingTokens());
        assertEquals(1, archive.prune(Collections.<String>emptyList()));
        assertTrue(archive.pendingTokens().isEmpty());
    }
}
