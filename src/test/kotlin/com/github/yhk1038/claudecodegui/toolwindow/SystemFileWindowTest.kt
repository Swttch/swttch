package com.github.yhk1038.claudecodegui.toolwindow

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SystemFileWindowTest {
    // One window for choosing files and folders, whatever the IDE version: the operating system's own.
    @Test
    fun `choosing files or folders opens the system window`() {
        assertTrue(leavesFileWindowToBackend(systemDialogAvailable = true, remoteDevHost = false))
    }

    // A window opened on the host of Remote Development is on a screen the person is not looking at.
    @Test
    fun `a remote development host keeps the IDE's window`() {
        assertFalse(leavesFileWindowToBackend(systemDialogAvailable = true, remoteDevHost = true))
    }

    @Test
    fun `the IDE keeps the window where no system window can be opened`() {
        assertFalse(leavesFileWindowToBackend(systemDialogAvailable = false, remoteDevHost = false))
    }
}
