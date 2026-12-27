package com.richardhan.jizhang;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Original receipt photos kept on the phone only (app-private files, never uploaded).
 *
 * <p>拍照記帳 copies the untouched photo bytes into {@code receipts/pending/<token>.jpg} while
 * the record waits for review. Confirming the record moves it to {@code receipts/<batchId>.jpg};
 * the sheet rows of that batch have ids {@code <batchId>-1, -2, …}, so the list can find it.
 * Discarding the record deletes the pending copy. Uninstalling the app removes all of them.
 */
final class ReceiptArchive {
    /** Larger files are not kept as originals (the photo still works for OCR and review). */
    static final long MAX_ORIGINAL_BYTES = 30L * 1024 * 1024;

    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9_-]{1,96}");
    private static final String SUFFIX = ".jpg";

    private final File root;

    ReceiptArchive(File filesDir) {
        this.root = new File(filesDir, "receipts");
    }

    /** Batch ids and pending tokens are hex/uuid-like; anything else is refused (no path tricks). */
    static boolean isSafeName(String name) {
        return name != null && NAME.matcher(name).matches();
    }

    File pendingDir() {
        return new File(root, "pending");
    }

    File keptFile(String id) {
        return new File(root, id + SUFFIX);
    }

    File pendingFile(String token) {
        return new File(pendingDir(), token + SUFFIX);
    }

    /**
     * Streams the photo into a pending file. Returns false (and leaves nothing behind) when the
     * photo is larger than {@link #MAX_ORIGINAL_BYTES} or cannot be written.
     */
    boolean savePending(String token, InputStream in) {
        if (!isSafeName(token) || in == null) return false;
        File dir = pendingDir();
        if (!dir.isDirectory() && !dir.mkdirs()) return false;
        File target = pendingFile(token);
        File part = new File(dir, token + ".part");
        boolean ok = false;
        try (OutputStream out = new FileOutputStream(part)) {
            byte[] chunk = new byte[64 * 1024];
            long total = 0;
            int n;
            while ((n = in.read(chunk)) != -1) {
                total += n;
                if (total > MAX_ORIGINAL_BYTES) return false;
                out.write(chunk, 0, n);
            }
            ok = total > 0;
        } catch (IOException e) {
            return false;
        } finally {
            if (!ok) part.delete();
        }
        if (!part.renameTo(target)) {
            part.delete();
            return false;
        }
        return true;
    }

    /** Moves a pending photo to the confirmed record. True when the record has a photo afterwards. */
    boolean keep(String token, String id) {
        if (!isSafeName(token) || !isSafeName(id)) return false;
        File source = pendingFile(token);
        File target = keptFile(id);
        if (target.isFile()) {
            source.delete();
            return true;
        }
        if (!source.isFile()) return false;
        return source.renameTo(target);
    }

    boolean discard(String token) {
        return isSafeName(token) && pendingFile(token).delete();
    }

    boolean delete(String id) {
        return isSafeName(id) && keptFile(id).delete();
    }

    /** Deletes pending photos whose record no longer exists (e.g. the app was killed mid-review). */
    int prune(Collection<String> keepTokens) {
        return prune(keepTokens, 0L, System.currentTimeMillis());
    }

    /**
     * Like {@link #prune(Collection)}, but leaves files younger than {@code minAgeMs} alone: a
     * screenshot shared on a cold start is saved here while the web app is still loading its
     * queue, before the record that will own it exists.
     */
    int prune(Collection<String> keepTokens, long minAgeMs, long nowMs) {
        Set<String> keep = new HashSet<>(keepTokens);
        int removed = 0;
        File[] files = pendingDir().listFiles();
        if (files == null) return 0;
        for (File file : files) {
            String name = file.getName();
            String token = name.endsWith(SUFFIX) ? name.substring(0, name.length() - SUFFIX.length()) : null;
            if (minAgeMs > 0 && nowMs - file.lastModified() < minAgeMs) continue;
            if ((token == null || !keep.contains(token)) && file.delete()) removed++;
        }
        return removed;
    }

    List<String> keptIds() {
        return names(root.listFiles());
    }

    List<String> pendingTokens() {
        return names(pendingDir().listFiles());
    }

    private static List<String> names(File[] files) {
        List<String> out = new ArrayList<>();
        if (files == null) return out;
        for (File file : files) {
            String name = file.getName();
            if (!file.isFile() || !name.endsWith(SUFFIX)) continue;
            String id = name.substring(0, name.length() - SUFFIX.length());
            if (isSafeName(id)) out.add(id);
        }
        return out;
    }
}
