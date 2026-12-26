package com.richardhan.jizhang;

import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginHandle;
import ee.forgr.capacitor.social.login.GoogleProvider;
import ee.forgr.capacitor.social.login.ModifiedMainActivityForSocialLoginPlugin;
import ee.forgr.capacitor.social.login.SocialLoginPlugin;

// Required so Google API scopes (Sheets) can complete authorization on Android.
public class MainActivity extends BridgeActivity implements ModifiedMainActivityForSocialLoginPlugin {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // A widget/shortcut deep link (jizhang://add/...) must start the camera or dictation
        // once. When Android recreates the activity (process death while the camera was open)
        // or relaunches the task from Recents, drop it so the action does not repeat.
        boolean fromHistory = (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        // A share-sheet intent (text, .eml or images) is likewise handled once; it must not be
        // imported again after process death or when the task is reopened from Recents.
        if ((savedInstanceState != null || fromHistory)
                && (QuickEntry.isQuickEntry(getIntent()) || ShareEntry.isShare(getIntent()))) {
            setIntent(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(this, MainActivity.class));
        }
        registerPlugin(LocalAiPlugin.class);
        registerPlugin(BookkeepingSpeechPlugin.class);
        registerPlugin(ReceiptPhotoPlugin.class);
        registerPlugin(StayLocationPlugin.class);
        registerPlugin(VideoReceiptPlugin.class);
        registerPlugin(NotificationCapturePlugin.class);
        registerPlugin(MealReminderPlugin.class);
        registerPlugin(BudgetAlertPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode >= GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MIN
                && requestCode < GoogleProvider.REQUEST_AUTHORIZE_GOOGLE_MAX) {
            PluginHandle pluginHandle = getBridge().getPlugin("SocialLogin");
            if (pluginHandle == null) {
                Log.i("Google Activity Result", "SocialLogin plugin handle is null");
                return;
            }
            Plugin plugin = pluginHandle.getInstance();
            if (!(plugin instanceof SocialLoginPlugin)) {
                Log.i("Google Activity Result", "SocialLogin plugin instance is not SocialLoginPlugin");
                return;
            }
            ((SocialLoginPlugin) plugin).handleGoogleLoginIntent(requestCode, data);
        }
    }

    // This function will never be called; the plugin only checks that the interface is implemented.
    @Override
    public void IHaveModifiedTheMainActivityForTheUseWithSocialLoginPlugin() {}
}
