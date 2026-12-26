package com.richardhan.jizhang;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class CsvFilesTest {
    @Test
    public void keepsChineseNamesAndAddsCsv() {
        assertEquals("拾帳-2026-12-20.csv", CsvFiles.safeFileName("拾帳-2026-12-20.csv"));
        assertEquals("拾帳-2026-12-20.csv", CsvFiles.safeFileName("拾帳-2026-12-20"));
    }

    @Test
    public void stripsPathsAndOddCharacters() {
        assertEquals("etc_passwd.csv", CsvFiles.safeFileName("../etc/passwd"));
        assertEquals("a_b.csv", CsvFiles.safeFileName("a b"));
        assertEquals("ji-zhang.csv", CsvFiles.safeFileName(""));
        assertEquals("ji-zhang.csv", CsvFiles.safeFileName(null));
    }
}
