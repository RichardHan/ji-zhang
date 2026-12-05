package com.richardhan.jizhang;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class QuickEntryTest {
    @Test
    public void widgetAndShortcutButtonsShareTheDeepLinks() {
        assertEquals("jizhang://add/photo", QuickEntry.url(QuickEntry.PHOTO));
        assertEquals("jizhang://add/voice", QuickEntry.url(QuickEntry.VOICE));
        assertEquals("jizhang://add/manual", QuickEntry.url(QuickEntry.MANUAL));
    }

    @Test
    public void deepLinksRoundTrip() {
        for (String action : new String[] {QuickEntry.PHOTO, QuickEntry.VOICE, QuickEntry.MANUAL}) {
            assertEquals(action, QuickEntry.actionOf(QuickEntry.url(action)));
        }
        assertEquals(QuickEntry.VOICE, QuickEntry.actionOf("jizhang://add/voice/"));
    }

    @Test
    public void unknownLinksAreNotQuickEntries() {
        assertNull(QuickEntry.actionOf(null));
        assertNull(QuickEntry.actionOf("jizhang://add/video"));
        assertNull(QuickEntry.actionOf("jizhang://add/"));
        assertNull(QuickEntry.actionOf("https://add/photo"));
        assertNull(QuickEntry.actionOf("jizhang://settings/photo"));
        assertThrows(IllegalArgumentException.class, () -> QuickEntry.url("video"));
    }
}
