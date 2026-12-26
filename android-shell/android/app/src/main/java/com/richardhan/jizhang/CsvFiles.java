package com.richardhan.jizhang;

/** File-name rules for the CSV export (kept separate so they can be unit-tested). */
final class CsvFiles {
    private CsvFiles() {}

    /** Keeps letters (any script), digits, dot, dash and underscore; always ends in .csv. */
    static String safeFileName(String requested) {
        String base = requested == null ? "" : requested.trim();
        if (base.toLowerCase(java.util.Locale.ROOT).endsWith(".csv")) base = base.substring(0, base.length() - 4);
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < base.length() && out.length() < 80; ) {
            int cp = base.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isLetterOrDigit(cp) || cp == '-' || cp == '_' || cp == '.') out.appendCodePoint(cp);
            else out.append('_');
        }
        String name = out.toString().replaceAll("^[._]+", "");
        return (name.isEmpty() ? "ji-zhang" : name) + ".csv";
    }
}
