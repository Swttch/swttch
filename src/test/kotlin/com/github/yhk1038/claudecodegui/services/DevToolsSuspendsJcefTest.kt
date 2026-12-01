package com.github.yhk1038.claudecodegui.services

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

/**
 * Unit tests for [devToolsSuspendsJcef]: where opening the embedded browser's DevTools
 * takes every JCEF view in the IDE down until it restarts (issue #690).
 */
class DevToolsSuspendsJcefTest {

    @Test
    fun `suspends on Windows with out-of-process JCEF`() {
        assertTrue(devToolsSuspendsJcef(isWindows = true, isRemoteJcef = true))
    }

    @Test
    fun `is safe on Windows with in-process JCEF`() {
        assertFalse(devToolsSuspendsJcef(isWindows = true, isRemoteJcef = false))
    }

    @Test
    fun `is safe on other systems`() {
        assertFalse(devToolsSuspendsJcef(isWindows = false, isRemoteJcef = true))
        assertFalse(devToolsSuspendsJcef(isWindows = false, isRemoteJcef = false))
    }
}
