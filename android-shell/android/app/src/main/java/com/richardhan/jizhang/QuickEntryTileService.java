package com.richardhan.jizhang;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * 「語音記帳」 Quick Settings tile (pull down the notification shade, then tap). It opens
 * jizhang://add/voice like the widget and App Shortcut, so the app starts Android dictation
 * in the foreground and shows the parsed entry for one-tap confirmation. The tile itself
 * never touches the microphone or the ledger.
 */
public final class QuickEntryTileService extends TileService {
    static final int REQUEST_CODE = 4;

    @Override
    public void onStartListening() {
        Tile tile = getQsTile();
        if (tile == null) return;
        tile.setState(Tile.STATE_INACTIVE);
        tile.setLabel(getString(R.string.quick_tile_label));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(getString(R.string.quick_tile_subtitle));
        }
        tile.updateTile();
    }

    @Override
    public void onClick() {
        // On the lock screen, unlock first so dictation opens in the unlocked app.
        if (isLocked()) unlockAndRun(this::openVoiceEntry);
        else openVoiceEntry();
    }

    @SuppressWarnings("deprecation")
    private void openVoiceEntry() {
        Intent intent = QuickEntry.intent(this, QuickEntry.VOICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Android 14+ only accepts a PendingIntent here.
            startActivityAndCollapse(PendingIntent.getActivity(this, REQUEST_CODE, intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        } else {
            startActivityAndCollapse(intent);
        }
    }
}
