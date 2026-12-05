package com.github.yhk1038.claudecodegui.bridge

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

/** A line the backend printed before `PORT:` is a debug line only when it carries the mark (#723). */
class PrePortDebugLineTest {

    @Test
    fun `a marked line is a debug line without its mark`() {
        assertEquals("[node-backend] a trace", prePortDebugText("DEBUG:[node-backend] a trace"))
    }

    @Test
    fun `any other boot line is not a debug line`() {
        assertNull(prePortDebugText("PHASE:CHECKING_POWERSHELL"))
        assertNull(prePortDebugText("[node-backend] mentions DEBUG: in the middle"))
    }
}
