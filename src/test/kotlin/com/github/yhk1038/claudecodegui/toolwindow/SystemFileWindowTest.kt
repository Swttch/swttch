package com.github.yhk1038.claudecodegui.toolwindow

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SystemFileWindowTest {
    // One window for picking files, whatever the IDE version: the IDE's own differs between versions, and
    // the newer one loses the extensions when several files are picked while Explorer hides them.
    @Test
    fun `picking files opens the system window`() {
        assertTrue(leavesFileWindowToBackend("files", systemDialogAvailable = true, remoteDevHost = false))
    }

    @Test
    fun `folders stay with the IDE`() {
        assertFalse(leavesFileWindowToBackend("folders", systemDialogAvailable = true, remoteDevHost = false))
        assertFalse(leavesFileWindowToBackend("both", systemDialogAvailable = true, remoteDevHost = false))
    }

    // A window opened on the host of Remote Development is on a screen the person is not looking at.
    @Test
    fun `a remote development host keeps the IDE's window`() {
        assertFalse(leavesFileWindowToBackend("files", systemDialogAvailable = true, remoteDevHost = true))
    }

    @Test
    fun `the IDE keeps the window where no system window can be opened`() {
        assertFalse(leavesFileWindowToBackend("files", systemDialogAvailable = false, remoteDevHost = false))
    }
}
