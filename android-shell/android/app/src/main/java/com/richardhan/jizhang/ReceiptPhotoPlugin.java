package com.richardhan.jizhang;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Parcelable;
import android.os.Process;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.json.JSONException;

@CapacitorPlugin(name = "ReceiptPhoto")
public final class ReceiptPhotoPlugin extends Plugin {
    private boolean selecting;

    // Cold start: the share sheet launched MainActivity with the ACTION_SEND intent, which
    // onNewIntent never reports. The events below are retained until the web app listens.
    @Override
    public void load() {
        Intent initial = getActivity() == null ? null : getActivity().getIntent();
        if (ShareEntry.isShare(initial)) handleOnNewIntent(initial);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (handleImageShare(intent)) return;
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        if ("message/rfc822".equals(intent.getType())) {
            Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            intent.removeExtra(Intent.EXTRA_STREAM);
            execute(() -> {
                JSObject share = new JSObject().put("mail", true);
                try {
                    if (!(stream instanceof Uri)) throw new IOException();
                    Uri uri = (Uri) stream;
                    if (!"content".equals(uri.getScheme()) || uri.getAuthority() == null || uri.getAuthority().contains("@")
                            || (getContext().getPackageName() + ".fileprovider").equals(uri.getAuthority())
                            || getContext().checkUriPermission(uri, Process.myPid(), Process.myUid(),
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) throw new IOException();
                    try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                        if (in == null) throw new IOException();
                        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                        byte[] chunk = new byte[8192];
                        int n;
                        while ((n = in.read(chunk)) != -1) {
                            if (bytes.size() + n > 12 * 1024 * 1024) throw new IOException();
                            bytes.write(chunk, 0, n);
                        }
                        share.put("eml", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
                    }
                } catch (IOException | RuntimeException e) {
                    share.put("error", "無法開啟分享的郵件，請選取 12 MB 以內的 .eml 或分享內文。");
                }
                notifyListeners("sharedInvoice", share, true);
            });
            return;
        }
        if (!"text/plain".equals(intent.getType())) return;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null) return;
        intent.removeExtra(Intent.EXTRA_TEXT);
        JSObject shared = new JSObject();
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject != null) shared.put("subject", subject.substring(0, Math.min(subject.length(), 1024)));
        if (text.length() > InvoiceDocument.MAX_TEXT) shared.put("error", "分享文字過長，請一次匯入一張發票。");
        else shared.put("text", text.toString());
        getBridge().execute(() -> notifyListeners("sharedInvoice", shared, true));
    }

    /**
     * Screenshots and photos from the share sheet. Each image is copied out of the sender's
     * content provider into the app cache (the grant ends with the sender's task), decoded with
     * the same downscale and EXIF rotation as 拍照記帳, OCR'd on the device, and deleted again.
     * One bad image only marks itself with an error; the others still arrive.
     */
    private boolean handleImageShare(Intent intent) {
        if (!ShareEntry.isShareAction(intent.getAction()) || !ShareEntry.isImageType(intent.getType())) return false;
        List<Uri> uris = new ArrayList<>();
        int skipped = 0;
        try {
            List<Object> streams = new ArrayList<>();
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Parcelable> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (many != null) streams.addAll(many);
            } else {
                streams.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
            }
            for (Object stream : streams) {
                if (!(stream instanceof Uri)) continue;
                if (uris.size() < ShareEntry.MAX_IMAGES) uris.add((Uri) stream);
                else skipped++;
            }
        } catch (RuntimeException e) {
            uris.clear();
        }
        // Consume the extra so a recreated activity does not import the same images again.
        intent.removeExtra(Intent.EXTRA_STREAM);
        final int skippedCount = skipped;
        execute(() -> {
            JSArray images = new JSArray();
            for (Uri uri : uris) images.put(readSharedImage(uri));
            if (uris.isEmpty()) {
                images.put(new JSObject().put("error", "沒有收到可讀取的圖片。"));
            }
            JSObject share = new JSObject().put("images", images);
            if (skippedCount > 0) share.put("skipped", skippedCount);
            notifyListeners("sharedImages", share, true);
        });
        return true;
    }

    private JSObject readSharedImage(Uri uri) {
        JSObject item = new JSObject();
        File file = null;
        try {
            if (!ShareEntry.isSafeStream(uri.getScheme(), uri.getAuthority(),
                    getContext().getPackageName() + ".fileprovider")) throw new IOException();
            file = File.createTempFile("share-image-", ".tmp", getContext().getCacheDir());
            // No pre-check of the grant: a missing permission surfaces as a SecurityException here.
            try (InputStream in = getContext().getContentResolver().openInputStream(uri);
                 FileOutputStream out = new FileOutputStream(file)) {
                if (in == null) throw new IOException();
                byte[] chunk = new byte[16 * 1024];
                long total = 0;
                int n;
                while ((n = in.read(chunk)) != -1) {
                    total += n;
                    if (total > ShareEntry.MAX_IMAGE_BYTES) throw new IOException();
                    out.write(chunk, 0, n);
                }
            }
            // Same screenshot shared twice -> same hash -> the web app adds nothing the 2nd time.
            item.put("sha256", sha256(file));
            Bitmap bitmap = decode(Uri.fromFile(file));
            try {
                float scale = ShareEntry.previewScale(bitmap.getWidth(), bitmap.getHeight(), ShareEntry.PREVIEW_MAX_SIDE);
                Bitmap preview = scale < 1f
                        ? Bitmap.createScaledBitmap(bitmap, Math.max(1, Math.round(bitmap.getWidth() * scale)),
                                Math.max(1, Math.round(bitmap.getHeight() * scale)), true)
                        : bitmap;
                try {
                    ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
                    preview.compress(Bitmap.CompressFormat.JPEG, 75, jpeg);
                    item.put("preview", "data:image/jpeg;base64," + Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP));
                } finally {
                    if (preview != bitmap) preview.recycle();
                }
                try (TextRecognizer recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())) {
                    item.put("text", Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0))).getText());
                } catch (Exception e) {
                    // Keep the preview so the user can still use AI or enter the fields by hand.
                    item.put("text", "");
                }
            } finally {
                bitmap.recycle();
            }
            // Keep the untouched image like 拍照記帳 until the record is confirmed or discarded.
            // A failure only means no original is kept.
            String token = UUID.randomUUID().toString().replace("-", "");
            try (InputStream in = new java.io.FileInputStream(file)) {
                if (archive().savePending(token, in)) item.put("original", token);
            } catch (IOException | RuntimeException e) {
                // no original
            }
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            item = new JSObject().put("error", "無法讀取這張圖片，請改選其他圖片或截圖。");
        } finally {
            if (file != null) file.delete();
        }
        return item;
    }

    private static String sha256(File file) throws IOException {
        try (InputStream in = new java.io.FileInputStream(file)) {
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
            byte[] chunk = new byte[64 * 1024];
            int n;
            while ((n = in.read(chunk)) != -1) digest.update(chunk, 0, n);
            return ShareEntry.hex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    @PluginMethod
    public void readMailAttachment(PluginCall call) {
        String data = call.getString("data", "");
        String type = call.getString("mimeType", "");
        if (data.length() > 16 * 1024 * 1024 || !("application/pdf".equals(type) || type.startsWith("image/"))) {
            call.reject("請選取 PDF 或圖片附件（上限 12 MB）。");
            return;
        }
        File file = null;
        try {
            file = File.createTempFile("mail-receipt-", ".tmp", getContext().getCacheDir());
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = Uri.fromFile(file);
            if ("application/pdf".equals(type)) {
                call.resolve(InvoiceDocument.read(getContext().getContentResolver(), uri, type));
            } else {
                Bitmap bitmap = decode(uri);
                try {
                    call.resolve(InvoiceDocument.readImage(bitmap));
                } finally {
                    bitmap.recycle();
                }
            }
        } catch (IOException | RuntimeException e) {
            call.reject("無法讀取附件。若有密碼，請改用可閱讀的收據或郵件文字。");
        } finally {
            if (file != null) file.delete();
        }
    }

    private File captureFile() {
        return new File(getContext().getCacheDir(), "pending-receipt-camera.jpg");
    }

    @PluginMethod
    public void select(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (selecting) {
                call.reject("正在選取收據照片。");
                return;
            }
            boolean camera = call.getBoolean("camera", false);
            try {
                Intent intent;
                if (camera) {
                    intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    if (intent.resolveActivity(getContext().getPackageManager()) == null) {
                        call.unavailable("找不到相機，請改用選取照片。");
                        return;
                    }
                    File file = captureFile();
                    if (file.exists() && !file.delete()) throw new IOException();
                    if (!file.createNewFile()) throw new IOException();
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                    intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } else {
                    intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                    if (call.getBoolean("invoice", false)) {
                        intent.setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,
                                new String[] {"image/*", "text/plain", "application/pdf"});
                    } else {
                        intent.setType("image/*");
                    }
                }
                selecting = true;
                startActivityForResult(call, intent, "onPhoto");
            } catch (RuntimeException | IOException e) {
                selecting = false;
                if (camera) captureFile().delete();
                call.reject("無法開啟相機或檔案選擇器。");
            }
        });
    }

    @ActivityCallback
    private void onPhoto(PluginCall call, ActivityResult result) {
        if (call == null || PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())
                || result.getResultCode() != Activity.RESULT_OK) {
            selecting = false;
            captureFile().delete();
            if (call != null) call.resolve();
            return;
        }
        boolean camera = call.getBoolean("camera", false);
        Intent data = result.getData();
        Uri uri = camera ? Uri.fromFile(captureFile()) : data == null ? null : data.getData();
        execute(() -> {
            try {
                if (!camera && (uri == null || !"content".equals(uri.getScheme())
                        || (getContext().getPackageName() + ".fileprovider").equals(uri.getAuthority()))) {
                    throw new IOException();
                }
                if (call.getBoolean("invoice", false)) {
                    String type = camera ? "image/jpeg" : getContext().getContentResolver().getType(uri);
                    if ("application/pdf".equals(type) || "text/plain".equals(type)) {
                        call.resolve(InvoiceDocument.read(getContext().getContentResolver(), uri, type));
                    } else if (type != null && type.startsWith("image/")) {
                        Bitmap image = decode(uri);
                        try {
                            call.resolve(InvoiceDocument.readImage(image));
                        } finally {
                            image.recycle();
                        }
                    } else {
                        call.reject("請選取 TXT、PDF 或發票圖片。");
                    }
                    return;
                }
                Bitmap bitmap = decode(uri);
                // Keep the untouched photo bytes on the phone until the record is confirmed or
                // discarded (see ReceiptArchive). A failure only means no original is kept.
                String original = keepOriginal(uri);
                ByteArrayOutputStream preview = new ByteArrayOutputStream();
                bitmap.compress(Bitmap.CompressFormat.JPEG, 78, preview);
                JSObject response = new JSObject().put("preview", "data:image/jpeg;base64,"
                        + Base64.encodeToString(preview.toByteArray(), Base64.NO_WRAP));
                if (original != null) response.put("original", original);
                try (TextRecognizer recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())) {
                    String text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0))).getText();
                    response.put("text", text);
                } catch (Exception e) {
                    // Keep the preview so the user can enter unreadable fields by hand.
                    response.put("text", "");
                } finally {
                    bitmap.recycle();
                }
                call.resolve(response);
            } catch (InvoiceDocument.ImportException e) {
                call.reject(e.getMessage());
            } catch (IOException | RuntimeException e) {
                call.reject("無法讀取這張照片，請重拍或選取其他影像。");
            } finally {
                if (camera) captureFile().delete();
                getActivity().runOnUiThread(() -> selecting = false);
            }
        });
    }

    private ReceiptArchive archive() {
        return new ReceiptArchive(getContext().getFilesDir());
    }

    private String keepOriginal(Uri uri) {
        String token = UUID.randomUUID().toString().replace("-", "");
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            return archive().savePending(token, in) ? token : null;
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    /** Confirmed record: move its pending original to receipts/<id>.jpg. */
    @PluginMethod
    public void keepReceipt(PluginCall call) {
        String token = call.getString("token", "");
        String id = call.getString("id", "");
        execute(() -> {
            boolean kept = archive().keep(token, id);
            JSObject result = new JSObject().put("kept", kept);
            if (kept) result.put("path", archive().keptFile(id).getAbsolutePath());
            call.resolve(result);
        });
    }

    @PluginMethod
    public void discardReceipt(PluginCall call) {
        String token = call.getString("token", "");
        execute(() -> call.resolve(new JSObject().put("removed", archive().discard(token))));
    }

    @PluginMethod
    public void deleteReceipt(PluginCall call) {
        String id = call.getString("id", "");
        execute(() -> call.resolve(new JSObject().put("removed", archive().delete(id))));
    }

    @PluginMethod
    public void listReceipts(PluginCall call) {
        execute(() -> {
            ReceiptArchive archive = archive();
            JSArray kept = new JSArray();
            for (String id : archive.keptIds()) {
                kept.put(new JSObject().put("id", id).put("path", archive.keptFile(id).getAbsolutePath()));
            }
            JSArray pending = new JSArray();
            for (String token : archive.pendingTokens()) {
                pending.put(new JSObject().put("token", token).put("path", archive.pendingFile(token).getAbsolutePath()));
            }
            call.resolve(new JSObject().put("kept", kept).put("pending", pending));
        });
    }

    /** Removes pending originals that no longer belong to a record waiting for review. */
    @PluginMethod
    public void pruneReceipts(PluginCall call) {
        JSArray keep = call.getArray("keep", new JSArray());
        List<String> tokens = new ArrayList<>();
        try {
            for (int i = 0; i < keep.length(); i++) tokens.add(keep.getString(i));
        } catch (JSONException e) {
            call.reject("待確認清單格式錯誤。");
            return;
        }
        execute(() -> call.resolve(new JSObject().put("removed",
                archive().prune(tokens, ShareEntry.PENDING_GRACE_MS, System.currentTimeMillis()))));
    }

    /**
     * CSV export. mode "share" (default) opens the Android share sheet (Drive, Gmail, LINE…);
     * mode "save" opens the system file picker so the user chooses where to save it.
     * The text is first written to cache/exports and dropped from the call, so a large export
     * is never kept in the activity's saved state while the picker is open.
     */
    @PluginMethod
    public void exportCsv(PluginCall call) {
        String csv = call.getString("csv", "");
        String fileName = CsvFiles.safeFileName(call.getString("fileName", ""));
        boolean save = "save".equals(call.getString("mode", "share"));
        call.getData().remove("csv");
        if (csv.isEmpty() || csv.length() > 20 * 1024 * 1024) {
            call.reject("沒有可匯出的記錄。");
            return;
        }
        execute(() -> {
            final File dir = exportDir();
            final File file = new File(dir, fileName);
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(csv.getBytes(StandardCharsets.UTF_8));
                }
            } catch (IOException | RuntimeException e) {
                call.reject("無法建立 CSV 檔案。");
                return;
            }
            getActivity().runOnUiThread(() -> {
                try {
                    if (save) {
                        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                .addCategory(Intent.CATEGORY_OPENABLE)
                                .setType("text/csv")
                                .putExtra(Intent.EXTRA_TITLE, fileName);
                        startActivityForResult(call, intent, "onCsvSaved");
                        return;
                    }
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                    Intent send = new Intent(Intent.ACTION_SEND)
                            .setType("text/csv")
                            .putExtra(Intent.EXTRA_STREAM, uri)
                            .putExtra(Intent.EXTRA_SUBJECT, fileName)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    send.setClipData(ClipData.newRawUri(fileName, uri));
                    getActivity().startActivity(Intent.createChooser(send, "匯出 CSV"));
                    call.resolve(new JSObject().put("shared", true));
                } catch (RuntimeException e) {
                    call.reject(save ? "無法開啟檔案儲存畫面，請改用「分享 CSV」。" : "找不到可以接收 CSV 的 App，請改用「存到手機」。");
                }
            });
        });
    }

    private File exportDir() {
        return new File(getContext().getCacheDir(), "exports");
    }

    @ActivityCallback
    private void onCsvSaved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        File file = new File(exportDir(), CsvFiles.safeFileName(call.getString("fileName", "")));
        execute(() -> {
            try (InputStream in = new java.io.FileInputStream(file);
                 OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException();
                byte[] chunk = new byte[64 * 1024];
                int n;
                while ((n = in.read(chunk)) != -1) out.write(chunk, 0, n);
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | RuntimeException e) {
                call.reject("無法寫入選擇的位置，請換一個資料夾再試。");
            }
        });
    }

    private Bitmap decode(Uri uri) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream stream = getContext().getContentResolver().openInputStream(uri)) {
            BitmapFactory.decodeStream(stream, null, options);
        }
        if (options.outWidth <= 0 || options.outHeight <= 0) throw new IOException();
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 2400) options.inSampleSize *= 2;
        options.inJustDecodeBounds = false;
        Bitmap bitmap;
        try (InputStream stream = getContext().getContentResolver().openInputStream(uri)) {
            bitmap = BitmapFactory.decodeStream(stream, null, options);
        }
        if (bitmap == null) throw new IOException();
        int orientation;
        try (InputStream stream = getContext().getContentResolver().openInputStream(uri)) {
            orientation = new ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
        } catch (IOException e) {
            return bitmap;
        }
        Matrix transform = new Matrix();
        switch (orientation) {
            case 2: transform.setScale(-1, 1); break;
            case 3: transform.setRotate(180); break;
            case 4: transform.setScale(1, -1); break;
            case 5: transform.setRotate(90); transform.postScale(-1, 1); break;
            case 6: transform.setRotate(90); break;
            case 7: transform.setRotate(-90); transform.postScale(-1, 1); break;
            case 8: transform.setRotate(-90); break;
            default: return bitmap;
        }
        Bitmap oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), transform, true);
        if (oriented != bitmap) bitmap.recycle();
        return oriented;
    }
}
