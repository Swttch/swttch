import { describe, it, expect, vi, beforeEach } from 'vitest';
import { homedir } from 'os';
import { join } from 'path';

// We need to mock fs modules to test readSettingsFile and saveSettingToFile
vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  rename: vi.fn(),
  // A failed rename deletes the temp file it left behind, and the bits of the
  // file being replaced are carried over, so the mock has to cover those too.
  stat: vi.fn(),
  chmod: vi.fn(),
  unlink: vi.fn(),
}));

vi.mock('fs', () => ({
  existsSync: vi.fn(),
}));

// We must access internal functions. Since validateSetting and generateSettingsContent
// are not exported, we test them indirectly through saveSettingToFile and readSettingsFile.
import { readFile, writeFile, mkdir, rename } from 'fs/promises';
import { existsSync } from 'fs';
import {
  readSettingsFile,
  saveSettingToFile,
  readMergedSettings,
  resolveClaudeConfigDirOverride,
  saveEnvVarToScope,
  saveSettingToScope,
} from '../settings';
import { DiffSurface, BrowserDiffPresentation } from '../../../shared';

const mockReadFile = vi.mocked(readFile);
const mockWriteFile = vi.mocked(writeFile);
const mockMkdir = vi.mocked(mkdir);
const mockRename = vi.mocked(rename);
const mockExistsSync = vi.mocked(existsSync);

describe('settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('saveSettingToFile() - validates settings via validateSetting()', () => {
    beforeEach(() => {
      // Make readSettingsFile return defaults for save operations
      mockExistsSync.mockReturnValue(false);
      mockMkdir.mockResolvedValue(undefined);
      mockWriteFile.mockResolvedValue(undefined);
      mockRename.mockResolvedValue(undefined);
    });

    it('should reject unknown settings key', async () => {
      const result = await saveSettingToFile('unknownKey', 'value');
      expect(result.status).toBe('error');
      expect(result.error).toContain('Unknown settings key');
    });

    it('should reject invalid theme value', async () => {
      const result = await saveSettingToFile('theme', 'invalid');
      expect(result.status).toBe('error');
      expect(result.error).toContain('theme must be one of');
    });

    it('keeps settings.js in the default folder even when CCG_HOME is set', async () => {
      // The IDE plugin (SettingsManager.kt) reads and writes this same file and does not know
      // CCG_HOME. If the backend moved its copy the two would work on different files.
      const saved = process.env.CCG_HOME;
      process.env.CCG_HOME = '/tmp/custom-ccg-home';
      try {
        const result = await saveSettingToFile('theme', 'dark');
        expect(result.status).toBe('ok');
        const defaultDir = join(homedir(), '.claude-code-gui');
        expect(mockMkdir).toHaveBeenCalledWith(defaultDir, { recursive: true });
        // The temp file sits next to settings.js and is renamed over it.
        const written = mockWriteFile.mock.calls.map((c) => String(c[0]));
        expect(written.length).toBeGreaterThan(0);
        expect(written.every((p) => p.startsWith(defaultDir))).toBe(true);
      } finally {
        if (saved === undefined) delete process.env.CCG_HOME;
        else process.env.CCG_HOME = saved;
      }
    });

    it('should accept valid theme values', async () => {
      for (const theme of ['system', 'light', 'dark']) {
        const result = await saveSettingToFile('theme', theme);
        expect(result.status).toBe('ok');
      }
    });

    it('should reject fontSize out of range', async () => {
      const tooSmall = await saveSettingToFile('fontSize', 7);
      expect(tooSmall.status).toBe('error');
      expect(tooSmall.error).toContain('fontSize must be an integer between 8 and 32');

      const tooLarge = await saveSettingToFile('fontSize', 33);
      expect(tooLarge.status).toBe('error');
    });

    // #680: the on/off switch is gone; the transcript window is sized by three numbers.
    it('rejects a page size outside 50..1000 and accepts the ends', async () => {
      for (const bad of [49, 1001, 75.5, 'x']) {
        const result = await saveSettingToFile('chatPageSize', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('chatPageSize must be an integer between 50 and 1000');
      }
      for (const good of [50, 200, 1000]) {
        expect((await saveSettingToFile('chatPageSize', good)).status).toBe('ok');
      }
    });

    // #708: a page counted in messages has its own key; the old one stays for plugins not yet updated.
    it('rejects a messages-per-page outside 10..1000 and accepts the ends', async () => {
      for (const bad of [9, 1001, 20.5, 'x', null]) {
        const result = await saveSettingToFile('chatMessagesPerPage', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('chatMessagesPerPage must be an integer between 10 and 1000');
      }
      for (const good of [10, 20, 1000]) {
        expect((await saveSettingToFile('chatMessagesPerPage', good)).status).toBe('ok');
      }
    });

    it('takes a boolean for chatWindowing and nothing else', async () => {
      for (const bad of ['yes', 1, null]) {
        const result = await saveSettingToFile('chatWindowing', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('chatWindowing must be a boolean');
      }
      for (const good of [true, false]) {
        expect((await saveSettingToFile('chatWindowing', good)).status).toBe('ok');
      }
    });

    // #763: the commit message settings.
    it('takes commit message instructions as null or a string of at most 8000 characters', async () => {
      for (const bad of ['x'.repeat(8_001), 1, true, []]) {
        const result = await saveSettingToFile('commitMessageInstructions', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('commitMessageInstructions must be null or a string');
      }
      for (const good of [null, '', 'Start with the ticket.\nNo body.', 'x'.repeat(8_000)]) {
        expect((await saveSettingToFile('commitMessageInstructions', good)).status).toBe('ok');
      }
    });

    it('takes a boolean for commitMessageUseClaudeMd and nothing else', async () => {
      for (const bad of ['yes', 1, null]) {
        const result = await saveSettingToFile('commitMessageUseClaudeMd', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('commitMessageUseClaudeMd must be a boolean');
      }
      for (const good of [true, false]) {
        expect((await saveSettingToFile('commitMessageUseClaudeMd', good)).status).toBe('ok');
      }
    });

    it('rejects a page count outside 2..20 and accepts the ends', async () => {
      for (const key of ['chatLatestPages', 'chatHistoryPages']) {
        for (const bad of [1, 21, 2.5]) {
          const result = await saveSettingToFile(key, bad);
          expect(result.status).toBe('error');
          expect(result.error).toContain(`${key} must be an integer between 2 and 20`);
        }
        for (const good of [2, 5, 20]) {
          expect((await saveSettingToFile(key, good)).status).toBe('ok');
        }
      }
    });

    it('no longer knows the old on/off switch', async () => {
      const result = await saveSettingToFile('chatPagination', true);
      expect(result.status).toBe('error');
      expect(result.error).toContain('Unknown settings key');
    });

    it('should reject non-integer fontSize', async () => {
      const result = await saveSettingToFile('fontSize', 12.5);
      expect(result.status).toBe('error');
    });

    it('should accept valid fontSize', async () => {
      const result = await saveSettingToFile('fontSize', 16);
      expect(result.status).toBe('ok');
    });

    // A path pasted from a file manager or a terminal often carries a trailing space,
    // and spawn treats the space as part of the filename (issue #446).
    it('should store a path setting with its surrounding whitespace removed', async () => {
      const result = await saveSettingToFile('cliPath', '  /home/deth/.local/bin/claude ');
      expect(result.status).toBe('ok');

      const [, content] = mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1];
      expect(content).toContain('cliPath: "/home/deth/.local/bin/claude"');
      expect(content).not.toContain('claude "');
    });

    it('should store a whitespace-only path setting as null', async () => {
      const result = await saveSettingToFile('cliPath', '   ');
      expect(result.status).toBe('ok');

      const [, content] = mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1];
      expect(content).toContain('cliPath: null');
    });

    it('should reject zoomLevel out of range', async () => {
      const tooSmall = await saveSettingToFile('zoomLevel', 0.4);
      expect(tooSmall.status).toBe('error');
      expect(tooSmall.error).toContain('zoomLevel must be a number between 0.5 and 3');

      const tooLarge = await saveSettingToFile('zoomLevel', 3.1);
      expect(tooLarge.status).toBe('error');
    });

    it('should accept fractional zoomLevel', async () => {
      const result = await saveSettingToFile('zoomLevel', 1.25);
      expect(result.status).toBe('ok');

      const reset = await saveSettingToFile('zoomLevel', 1);
      expect(reset.status).toBe('ok');
    });

    it('should reject lineHeight out of range', async () => {
      const tooSmall = await saveSettingToFile('lineHeight', 0.4);
      expect(tooSmall.status).toBe('error');
      expect(tooSmall.error).toContain('lineHeight must be a number between 0.5 and 10');

      const tooLarge = await saveSettingToFile('lineHeight', 10.1);
      expect(tooLarge.status).toBe('error');
    });

    it('should accept a boolean copyOnSelect and reject the rest', async () => {
      for (const ok of [true, false]) {
        expect((await saveSettingToFile('copyOnSelect', ok)).status).toBe('ok');
      }
      const bad = await saveSettingToFile('copyOnSelect', 'yes');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('copyOnSelect must be a boolean');
    });

    it('should accept a wheelScrollSpeed from 0.5 to 5 and reject the rest', async () => {
      for (const ok of [0.5, 1, 2.25, 5]) {
        expect((await saveSettingToFile('wheelScrollSpeed', ok)).status).toBe('ok');
      }
      const tooSmall = await saveSettingToFile('wheelScrollSpeed', 0.4);
      expect(tooSmall.status).toBe('error');
      expect(tooSmall.error).toContain('wheelScrollSpeed must be a number between 0.5 and 5');
      expect((await saveSettingToFile('wheelScrollSpeed', 5.1)).status).toBe('error');
      expect((await saveSettingToFile('wheelScrollSpeed', 'fast')).status).toBe('error');
    });

    it('should accept fractional lineHeight', async () => {
      const result = await saveSettingToFile('lineHeight', 1.8);
      expect(result.status).toBe('ok');

      const wide = await saveSettingToFile('lineHeight', 8);
      expect(wide.status).toBe('ok');
    });

    it('should accept a font family name, a list of them and null for the chat and code fonts', async () => {
      for (const key of ['chatFontFamily', 'codeFontFamily']) {
        expect((await saveSettingToFile(key, 'Google Sans Code')).status).toBe('ok');
        expect((await saveSettingToFile(key, "'JetBrains Mono', Consolas, monospace")).status).toBe('ok');
        expect((await saveSettingToFile(key, 'D2Coding알파')).status).toBe('ok');
        expect((await saveSettingToFile(key, null)).status).toBe('ok');
      }
    });

    it('should reject a font family that is empty, too long or could end the CSS declaration', async () => {
      for (const key of ['chatFontFamily', 'codeFontFamily']) {
        for (const bad of ['', '   ', 42, 'a'.repeat(201), 'Arial; color: red', 'x} body {', 'url(javascript:1)', 'a\\b']) {
          const result = await saveSettingToFile(key, bad);
          expect(result.status).toBe('error');
          expect(result.error).toContain('must be null or a font family name');
        }
      }
    });

    it('should reject a non-boolean chatFontFromIde and codeFontFromIde and accept a boolean', async () => {
      for (const key of ['chatFontFromIde', 'codeFontFromIde']) {
        expect((await saveSettingToFile(key, 'yes')).status).toBe('error');
        expect((await saveSettingToFile(key, true)).status).toBe('ok');
      }
    });

    it('should reject non-boolean debugMode', async () => {
      const result = await saveSettingToFile('debugMode', 'true');
      expect(result.status).toBe('error');
      expect(result.error).toContain('must be a boolean');
    });

    it('should accept boolean debugMode', async () => {
      const result = await saveSettingToFile('debugMode', true);
      expect(result.status).toBe('ok');
    });

    it('should reject invalid logLevel', async () => {
      const result = await saveSettingToFile('logLevel', 'verbose');
      expect(result.status).toBe('error');
      expect(result.error).toContain('logLevel must be one of');
    });

    it('should accept valid logLevel values', async () => {
      for (const level of ['debug', 'info', 'warn', 'error']) {
        const result = await saveSettingToFile('logLevel', level);
        expect(result.status).toBe('ok');
      }
    });

    it('should accept null cliPath', async () => {
      const result = await saveSettingToFile('cliPath', null);
      expect(result.status).toBe('ok');
    });

    it('should accept string cliPath', async () => {
      const result = await saveSettingToFile('cliPath', '/usr/bin/claude');
      expect(result.status).toBe('ok');
    });

    it('should reject non-string non-null cliPath', async () => {
      const result = await saveSettingToFile('cliPath', 123);
      expect(result.status).toBe('error');
      expect(result.error).toContain('cliPath must be a string or null');
    });

    it('should accept null terminalApp', async () => {
      const result = await saveSettingToFile('terminalApp', null);
      expect(result.status).toBe('ok');
    });

    it('should reject non-string non-null terminalApp', async () => {
      const result = await saveSettingToFile('terminalApp', 42);
      expect(result.status).toBe('error');
      expect(result.error).toContain('terminalApp must be a string or null');
    });

    it('should accept null openFilesWith', async () => {
      const result = await saveSettingToFile('openFilesWith', null);
      expect(result.status).toBe('ok');
    });

    it('should accept string openFilesWith', async () => {
      const result = await saveSettingToFile('openFilesWith', 'Cursor');
      expect(result.status).toBe('ok');
    });

    it('should reject non-string non-null openFilesWith', async () => {
      const result = await saveSettingToFile('openFilesWith', 42);
      expect(result.status).toBe('error');
      expect(result.error).toContain('openFilesWith must be a string or null');
    });

    it('should accept null openFilesWithCustom', async () => {
      const result = await saveSettingToFile('openFilesWithCustom', null);
      expect(result.status).toBe('ok');
    });

    it('should accept a valid openFilesWithCustom object', async () => {
      const result = await saveSettingToFile('openFilesWithCustom', {
        path: '/usr/bin/subl',
        arguments: '%TARGET_PATH%',
      });
      expect(result.status).toBe('ok');
    });

    it('should reject openFilesWithCustom that is not an object', async () => {
      const result = await saveSettingToFile('openFilesWithCustom', 'not-an-object');
      expect(result.status).toBe('error');
      expect(result.error).toContain('openFilesWithCustom must be an object or null');
    });

    it('should reject openFilesWithCustom that is an array', async () => {
      const result = await saveSettingToFile('openFilesWithCustom', ['x']);
      expect(result.status).toBe('error');
      expect(result.error).toContain('openFilesWithCustom must be an object or null');
    });

    it('should reject openFilesWithCustom missing path/arguments', async () => {
      const result = await saveSettingToFile('openFilesWithCustom', { path: '/usr/bin/subl' });
      expect(result.status).toBe('error');
      expect(result.error).toContain('openFilesWithCustom must have string "path" and "arguments"');
    });

    it('should reject openFilesWithCustom with non-string fields', async () => {
      const result = await saveSettingToFile('openFilesWithCustom', { path: 123, arguments: '%TARGET_PATH%' });
      expect(result.status).toBe('error');
      expect(result.error).toContain('openFilesWithCustom must have string "path" and "arguments"');
    });

    it('should accept null nodePath', async () => {
      const result = await saveSettingToFile('nodePath', null);
      expect(result.status).toBe('ok');
    });

    it('should accept string nodePath', async () => {
      const result = await saveSettingToFile('nodePath', '/usr/bin/node');
      expect(result.status).toBe('ok');
    });

    it('should reject non-string non-null nodePath', async () => {
      const result = await saveSettingToFile('nodePath', 123);
      expect(result.status).toBe('error');
      expect(result.error).toContain('nodePath must be a string or null');
    });

    it('should accept valid hostMode values', async () => {
      for (const mode of ['editor-tab', 'tool-window']) {
        const result = await saveSettingToFile('hostMode', mode);
        expect(result.status).toBe('ok');
      }
    });

    it('should reject invalid hostMode value', async () => {
      const result = await saveSettingToFile('hostMode', 'sidebar');
      expect(result.status).toBe('error');
      expect(result.error).toContain('hostMode must be one of');
    });

    it('should accept valid uiDirection values', async () => {
      for (const dir of ['ltr', 'rtl']) {
        const result = await saveSettingToFile('uiDirection', dir);
        expect(result.status).toBe('ok');
      }
    });

    it('should reject invalid uiDirection value', async () => {
      const result = await saveSettingToFile('uiDirection', 'vertical');
      expect(result.status).toBe('error');
      expect(result.error).toContain('uiDirection must be one of');
    });

    it('should accept an env object of string values', async () => {
      const result = await saveSettingToFile('env', { CLAUDE_CONFIG_DIR: '/home/u/.claude-work' });
      expect(result.status).toBe('ok');
    });

    it('should accept an empty env object', async () => {
      const result = await saveSettingToFile('env', {});
      expect(result.status).toBe('ok');
    });

    it('should reject env that is not an object', async () => {
      const result = await saveSettingToFile('env', 'CLAUDE_CONFIG_DIR=/x');
      expect(result.status).toBe('error');
      expect(result.error).toContain('env must be an object');
    });

    it('should reject env that is an array', async () => {
      const result = await saveSettingToFile('env', ['/x']);
      expect(result.status).toBe('error');
      expect(result.error).toContain('env must be an object');
    });

    it('should reject env with a non-string value', async () => {
      const result = await saveSettingToFile('env', { CLAUDE_CONFIG_DIR: 123 });
      expect(result.status).toBe('error');
      expect(result.error).toContain('must be a string');
    });

    // GUI-only keys migrated out of native Claude settings (settings-migration.ts).
    it('should accept string or null uiLanguage', async () => {
      expect((await saveSettingToFile('uiLanguage', 'korean')).status).toBe('ok');
      expect((await saveSettingToFile('uiLanguage', null)).status).toBe('ok');
    });

    it('should reject non-string non-null uiLanguage', async () => {
      const result = await saveSettingToFile('uiLanguage', 5);
      expect(result.status).toBe('error');
      expect(result.error).toContain('uiLanguage must be a string or null');
    });

    it('should accept a voice object', async () => {
      expect((await saveSettingToFile('voice', {})).status).toBe('ok');
      expect((await saveSettingToFile('voice', { speechLanguage: 'ko' })).status).toBe('ok');
      expect((await saveSettingToFile('voice', { speechLanguage: null })).status).toBe('ok');
    });

    it('should accept a sessionMcp object with a boolean enabled and area names', async () => {
      expect((await saveSettingToFile('sessionMcp', {})).status).toBe('ok');
      expect((await saveSettingToFile('sessionMcp', { enabled: true, areas: ['session_mgmt', 'pr'] })).status).toBe('ok');
      expect((await saveSettingToFile('sessionMcp', { enabled: false, areas: [] })).status).toBe('ok');
    });

    it('should reject a sessionMcp that is not an object, has a non-boolean enabled, or bad area names', async () => {
      for (const bad of ['on', null, [], { enabled: 'yes' }, { areas: 'pr' }, { areas: ['../evil'] }, { areas: [1] }]) {
        const result = await saveSettingToFile('sessionMcp', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('sessionMcp');
      }
    });

    it('should reject a non-object voice', async () => {
      const result = await saveSettingToFile('voice', 'ko');
      expect(result.status).toBe('error');
      expect(result.error).toContain('voice must be an object');
    });

    it('should accept a voice.shortcut with a real modifier', async () => {
      for (const shortcut of ['Alt+D', 'Ctrl+Shift+K', 'Meta+Enter', 'Ctrl+Alt+Meta+X']) {
        const result = await saveSettingToFile('voice', { shortcut });
        expect(result.status, shortcut).toBe('ok');
      }
      expect((await saveSettingToFile('voice', { shortcut: null })).status).toBe('ok');
    });

    it('should reject a voice.shortcut that would swallow typing', async () => {
      // A bare key, or one with only Shift, is a character the user is trying
      // to type — binding it makes the composer unusable.
      for (const shortcut of ['D', 'Shift+D', 'Alt', '', 'Alt+', 5]) {
        const result = await saveSettingToFile('voice', { shortcut });
        expect(result.status, String(shortcut)).toBe('error');
      }
    });

    it('should accept a voice.silenceTimeout in range', async () => {
      // 15 is where the service stops listening on its own.
      for (const seconds of [1, 5, 15]) {
        expect((await saveSettingToFile('voice', { silenceTimeout: seconds })).status).toBe('ok');
      }
    });

    it('should reject a voice.silenceTimeout out of range', async () => {
      // 0 is rejected too: "never stop" is not something we can honour when
      // the service ends the recording at 15s of silence regardless.
      for (const seconds of [0, -1, 16, 600]) {
        const result = await saveSettingToFile('voice', { silenceTimeout: seconds });
        expect(result.status).toBe('error');
        expect(result.error).toContain('voice.silenceTimeout must be an integer between 1 and 15');
      }
    });

    it('should accept the read-aloud choices, each one also as null (follow)', async () => {
      expect((await saveSettingToFile('voice', { readAloudLanguage: 'ko', readAloudVoice: 'buttery', readAloudSpeed: 0.8 })).status).toBe('ok');
      expect((await saveSettingToFile('voice', { readAloudLanguage: null, readAloudVoice: null, readAloudSpeed: null })).status).toBe('ok');
    });

    it('should reject a read-aloud speed out of range or not a number', async () => {
      for (const speed of [0.5, 2, '1.0', NaN]) {
        const result = await saveSettingToFile('voice', { readAloudSpeed: speed });
        expect(result.status, String(speed)).toBe('error');
        expect(result.error).toContain('voice.readAloudSpeed');
      }
    });

    it('should reject a read-aloud language or voice that is not a string', async () => {
      expect((await saveSettingToFile('voice', { readAloudLanguage: 5 })).status).toBe('error');
      expect((await saveSettingToFile('voice', { readAloudVoice: {} })).status).toBe('error');
    });

    it('should reject a non-integer voice.silenceTimeout', async () => {
      const result = await saveSettingToFile('voice', { silenceTimeout: 1.5 });
      expect(result.status).toBe('error');
    });

    it('should reject a non-string voice.speechLanguage', async () => {
      const result = await saveSettingToFile('voice', { speechLanguage: 5 });
      expect(result.status).toBe('error');
      expect(result.error).toContain('voice.speechLanguage must be a string or null');
    });

    it('should accept string or null language (Claude response language)', async () => {
      expect((await saveSettingToFile('language', 'japanese')).status).toBe('ok');
      expect((await saveSettingToFile('language', null)).status).toBe('ok');
    });

    it('should reject non-string non-null language', async () => {
      const result = await saveSettingToFile('language', true);
      expect(result.status).toBe('error');
      expect(result.error).toContain('language must be a string or null');
    });

    it('should accept boolean GUI-only toggles and reject non-boolean', async () => {
      for (const key of [
        'useCtrlEnterToSend',
        'focusInputOnEditorContext',
        'autoResumeOnLimit',
        'allowAllCommandsByDefault',
        'attachEditorContext',
      ]) {
        expect((await saveSettingToFile(key, true)).status).toBe('ok');
        expect((await saveSettingToFile(key, false)).status).toBe('ok');
        const bad = await saveSettingToFile(key, 'yes');
        expect(bad.status).toBe('error');
        expect(bad.error).toContain('must be a boolean');
      }
    });

    it('should accept the composer shortcut modes, null, and nothing else', async () => {
      for (const [key, modes] of [
        ['composerSendShortcut', ['enter', 'modEnter', 'custom']],
        ['composerNewlineShortcut', ['shiftEnter', 'enter', 'custom']],
      ] as const) {
        for (const mode of modes) {
          expect((await saveSettingToFile(key, mode)).status).toBe('ok');
        }
        // Null is a real value: it says the user never chose, which hands the
        // answer to the legacy useCtrlEnterToSend.
        expect((await saveSettingToFile(key, null)).status).toBe('ok');

        const bad = await saveSettingToFile(key, 'shiftEnterAlways');
        expect(bad.status).toBe('error');
        expect(bad.error).toContain('must be null or one of');
      }
    });

    it('should accept the next-model key modes, null, and nothing else (#796)', async () => {
      for (const mode of ['default', 'custom', 'off']) {
        expect((await saveSettingToFile('rotateModelShortcut', mode)).status).toBe('ok');
      }
      expect((await saveSettingToFile('rotateModelShortcut', null)).status).toBe('ok');
      expect((await saveSettingToFile('rotateModelShortcutCustom', 'Alt+M')).status).toBe('ok');
      expect((await saveSettingToFile('rotateModelShortcutCustom', null)).status).toBe('ok');

      const bad = await saveSettingToFile('rotateModelShortcut', 'sometimes');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('must be null or one of');
      expect((await saveSettingToFile('rotateModelShortcutCustom', 42)).status).toBe('error');
    });

    it('should accept the follow-up behaviours, null, and nothing else', async () => {
      for (const mode of ['queue', 'steer']) {
        expect((await saveSettingToFile('composerFollowUpBehavior', mode)).status).toBe('ok');
      }
      // Null is a real value: it says the user never chose, which reads as steer.
      expect((await saveSettingToFile('composerFollowUpBehavior', null)).status).toBe('ok');

      const bad = await saveSettingToFile('composerFollowUpBehavior', 'interrupt');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('must be null or one of');
    });

    it('should accept the context badge displays and nothing else', async () => {
      for (const display of ['percent', 'tokens', 'none']) {
        expect((await saveSettingToFile('contextBadgeDisplay', display)).status).toBe('ok');
      }
      // Unlike the follow-up behaviour, null is not a value: the default is stored as "percent".
      for (const bad of [null, 'bytes']) {
        const result = await saveSettingToFile('contextBadgeDisplay', bad);
        expect(result.status).toBe('error');
        expect(result.error).toContain('contextBadgeDisplay must be one of');
      }
    });

    it('should accept a recorded composer combination as a string or null', async () => {
      for (const key of ['composerSendShortcutCustom', 'composerNewlineShortcutCustom']) {
        expect((await saveSettingToFile(key, 'Meta+Enter')).status).toBe('ok');
        expect((await saveSettingToFile(key, null)).status).toBe('ok');

        const bad = await saveSettingToFile(key, 13);
        expect(bad.status).toBe('error');
        expect(bad.error).toContain('must be a string or null');
      }
    });

    // Legacy keys stay writable with null so the migration can clear them after
    // copying the value into the native file. Rejecting null would strand the
    // old value here forever.
    it('should accept null for legacy keys the migration clears', async () => {
      // showDiffInIde is cleared by an app→app migration onto diffSurface. If a
      // null write were rejected the old key would stay in the file forever and
      // the migration would retry the same failing write on every startup.
      for (const key of ['language', 'respectGitignoreForContext', 'showDiffInIde']) {
        expect((await saveSettingToFile(key, null)).status).toBe('ok');
      }
    });

    it('should accept the named diff surfaces and reject anything else', async () => {
      for (const surface of Object.values(DiffSurface)) {
        expect((await saveSettingToFile('diffSurface', surface)).status).toBe('ok');
      }
      const bad = await saveSettingToFile('diffSurface', 'editor');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('diffSurface must be one of');
    });

    it('should accept the named browser presentations and reject anything else', async () => {
      for (const presentation of Object.values(BrowserDiffPresentation)) {
        expect((await saveSettingToFile('browserDiffPresentation', presentation)).status).toBe('ok');
      }
      const bad = await saveSettingToFile('browserDiffPresentation', 'popup');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('browserDiffPresentation must be one of');
    });

    it('should accept boolean or null ultracode and reject other types', async () => {
      expect((await saveSettingToFile('ultracode', true)).status).toBe('ok');
      expect((await saveSettingToFile('ultracode', null)).status).toBe('ok');
      const bad = await saveSettingToFile('ultracode', 'on');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('ultracode must be a boolean or null');
    });

    it('should accept boolean or null notificationBanner and reject other types', async () => {
      expect((await saveSettingToFile('notificationBanner', true)).status).toBe('ok');
      expect((await saveSettingToFile('notificationBanner', false)).status).toBe('ok');
      // Null is a real value: it says the OS permission was never asked.
      expect((await saveSettingToFile('notificationBanner', null)).status).toBe('ok');
      const bad = await saveSettingToFile('notificationBanner', 'on');
      expect(bad.status).toBe('error');
      expect(bad.error).toContain('notificationBanner must be a boolean or null');
    });

    // autoOpenDiffOnPermission once fell through into the notificationBanner
    // case, which let null in and named the wrong key in the error (issue #504).
    it('should accept only a boolean autoOpenDiffOnPermission', async () => {
      expect((await saveSettingToFile('autoOpenDiffOnPermission', true)).status).toBe('ok');
      expect((await saveSettingToFile('autoOpenDiffOnPermission', false)).status).toBe('ok');
      for (const value of [null, 'yes']) {
        const bad = await saveSettingToFile('autoOpenDiffOnPermission', value);
        expect(bad.status).toBe('error');
        expect(bad.error).toBe('autoOpenDiffOnPermission must be a boolean');
      }
    });

    // dockLayout holds the header dock arrangement: `order` is the row order of
    // every overflow-menu item, `visible` names which of them also sit outside
    // as icons. The backend validates the SHAPE only and deliberately does not
    // know the item ids — those belong to the webview registry, and duplicating
    // the list here would mean editing two places to add one icon. An id the
    // webview no longer knows (or a `visible` id `order` does not contain) is
    // dropped when it normalizes the layout, so an unknown string is harmless.
    describe('dockLayout', () => {
      it('accepts a well-formed layout', async () => {
        const result = await saveSettingToFile('dockLayout', {
          order: ['newTab', 'settings', 'tunnel'],
          visible: ['settings'],
        });
        expect(result.status).toBe('ok');
      });

      it('accepts empty arrays (not configured yet)', async () => {
        expect((await saveSettingToFile('dockLayout', { order: [], visible: [] })).status).toBe('ok');
      });

      it('rejects a non-object', async () => {
        for (const bad of ['nope', 42, null, true]) {
          const result = await saveSettingToFile('dockLayout', bad);
          expect(result.status).toBe('error');
          expect(result.error).toContain('dockLayout must be an object');
        }
      });

      it('rejects an array', async () => {
        const result = await saveSettingToFile('dockLayout', ['newTab']);
        expect(result.status).toBe('error');
        expect(result.error).toContain('dockLayout must be an object');
      });

      it('rejects when order or visible is not an array', async () => {
        const missingVisible = await saveSettingToFile('dockLayout', { order: [] });
        expect(missingVisible.status).toBe('error');
        expect(missingVisible.error).toContain('dockLayout.order and dockLayout.visible must both be arrays');

        const badOrder = await saveSettingToFile('dockLayout', { order: 'newTab', visible: [] });
        expect(badOrder.status).toBe('error');
        expect(badOrder.error).toContain('dockLayout.order and dockLayout.visible must both be arrays');
      });

      it('rejects non-string entries', async () => {
        const result = await saveSettingToFile('dockLayout', { order: [1], visible: [] });
        expect(result.status).toBe('error');
        expect(result.error).toContain('dockLayout entries must be strings');
      });

      // A duplicate in `order` would leave two rows claiming the same position
      // and make the drag reorder ambiguous about which copy moved.
      it('rejects a duplicated id in order', async () => {
        const result = await saveSettingToFile('dockLayout', {
          order: ['newTab', 'newTab'],
          visible: [],
        });
        expect(result.status).toBe('error');
        expect(result.error).toContain('dockLayout.order entries must be unique');
      });

      it('serializes the layout into the settings file', async () => {
        mockExistsSync.mockReturnValue(true);
        mockReadFile.mockResolvedValue('export default { theme: "system" };');

        const result = await saveSettingToFile('dockLayout', { order: ['newTab'], visible: ['newTab'] });
        expect(result.status).toBe('ok');

        const [, content] = mockWriteFile.mock.calls[mockWriteFile.mock.calls.length - 1];
        expect(String(content)).toContain('dockLayout: {"order":["newTab"],"visible":["newTab"]}');
      });
    });
  });

  describe('saveSettingToFile() - atomic write via temp file + rename', () => {
    beforeEach(() => {
      // existsSync=true + a parseable file so readSettingsFile() (called first
      // by doSaveSettingToFile) doesn't itself perform a "create defaults"
      // writeFile — keeping the writeFile/rename call counts below scoped to
      // the atomic write path alone.
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`export default { theme: "system" };`);
      mockMkdir.mockResolvedValue(undefined);
      mockWriteFile.mockResolvedValue(undefined);
      mockRename.mockResolvedValue(undefined);
    });

    it('writes to a temp file and renames it onto the real settings path', async () => {
      const result = await saveSettingToFile('theme', 'dark');
      expect(result.status).toBe('ok');

      expect(mockWriteFile).toHaveBeenCalledTimes(1);
      const [tmpPath, content] = mockWriteFile.mock.calls[0];
      expect(String(tmpPath)).toContain('.tmp-');
      expect(String(tmpPath).endsWith('settings.js')).toBe(false);
      expect(String(content)).toContain('theme: "dark"');

      expect(mockRename).toHaveBeenCalledTimes(1);
      const [renameFrom, renameTo] = mockRename.mock.calls[0];
      expect(renameFrom).toBe(tmpPath);
      expect(String(renameTo).endsWith('settings.js')).toBe(true);
    });

    it('never leaves the settings file content half-written when rename fails', async () => {
      mockRename.mockRejectedValueOnce(new Error('rename failed'));

      const result = await saveSettingToFile('theme', 'dark');

      expect(result.status).toBe('error');
      expect(result.error).toContain('rename failed');
    });
  });

  describe('saveSettingToFile() - write serialization', () => {
    beforeEach(() => {
      // existsSync=true + a parseable file so readSettingsFile() never takes
      // the "create defaults" writeFile branch — isolates the order tracking
      // below to exactly one writeFile call per saveSettingToFile.
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`export default { theme: "system" };`);
      mockMkdir.mockResolvedValue(undefined);
      mockRename.mockResolvedValue(undefined);
    });

    it('serializes concurrent writes so each write finishes before the next starts', async () => {
      const order: string[] = [];
      let callIndex = 0;
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        const myIndex = callIndex++;
        order.push(`start-${myIndex}`);
        // Yield a microtask so an interleaved implementation would show up.
        await Promise.resolve();
        order.push(`end-${myIndex}`);
        void content;
      }) as unknown as typeof writeFile);

      const [r1, r2, r3] = await Promise.all([
        saveSettingToFile('fontSize', 14),
        saveSettingToFile('fontSize', 15),
        saveSettingToFile('fontSize', 16),
      ]);

      expect(r1.status).toBe('ok');
      expect(r2.status).toBe('ok');
      expect(r3.status).toBe('ok');
      // Each write must fully complete (start-N, end-N) before the next write starts.
      expect(order).toEqual(['start-0', 'end-0', 'start-1', 'end-1', 'start-2', 'end-2']);
    });

    it('keeps the write chain alive after a failing write so later writes still run', async () => {
      const first = await saveSettingToFile('theme', 'not-a-real-theme');
      expect(first.status).toBe('error');

      mockWriteFile.mockResolvedValue(undefined);
      const second = await saveSettingToFile('theme', 'dark');
      expect(second.status).toBe('ok');
    });
  });

  describe('readSettingsFile()', () => {
    it('should return defaults and create file when settings file does not exist', async () => {
      mockExistsSync.mockReturnValue(false);
      mockMkdir.mockResolvedValue(undefined);
      mockWriteFile.mockResolvedValue(undefined);

      const result = await readSettingsFile();

      expect(result).toEqual({
        cliPath: null,
        nodePath: null,
        theme: 'system',
        fontSize: 16,
        zoomLevel: 1,
        lineHeight: null,
        chatFontFamily: null,
        chatFontFromIde: false,
        codeFontFamily: null,
        codeFontFromIde: false,
        desktopScaleMigrated: false,
        autoScrollThreshold: 80,
        wheelScrollSpeed: 1,
        softWrap: false,
        debugMode: false,
        logLevel: 'info',
        terminalApp: null,
        openFilesWith: null,
        openFilesWithCustom: null,
        hostMode: 'editor-tab',
        openSettingsAs: 'overlay',
        chatWindowing: true,
        chatPageSize: 50,
        chatMessagesPerPage: 20,
        chatPageSizeMigrated: false,
        chatLatestPages: 5,
        chatHistoryPages: 5,
        hideToolCalls: false,
        inlineVisuals: true,
        transcriptViewMode: 'normal',
        transcriptViewModeBySession: {},
        runViewPlacement: null,
        includeNestedSessions: false,
        uiDirection: 'ltr',
        uiLanguage: null,
        voice: {},
        sessionMcp: { enabled: true, areas: ['session_mgmt', 'session'] },
        useCtrlEnterToSend: false,
        composerSendShortcut: null,
        composerSendShortcutCustom: null,
        composerNewlineShortcut: null,
        composerNewlineShortcutCustom: null,
        composerFollowUpBehavior: null,
        rotateModelShortcut: null,
        rotateModelShortcutCustom: null,
        contextBadgeDisplay: "percent",
        notificationBanner: null,
        notificationSound: null,
        notificationSoundVolume: 5,
        focusInputOnEditorContext: true,
        autoResumeOnLimit: false,
        desktopSessionSync: false,
        sessionListDragDrop: false,
        allowAllCommandsByDefault: false,
        attachEditorContext: true,
        autoOpenDiffOnPermission: true,
        commitMessageInstructions: null,
        commitMessageUseClaudeMd: false,
        diffSurface: DiffSurface.IDE,
        browserDiffPresentation: BrowserDiffPresentation.NEW_TAB,
        ultracode: null,
        syncModelToDefault: true,
        generateSessionTitles: true,
        sessionTitleFromLastPrompt: true,
        copyOnSelect: false,
        dockLayout: { order: [], visible: [] },
        env: {},
        language: null,
        respectGitignoreForContext: false,
        showDiffInIde: null,
      });
      expect(mockWriteFile).toHaveBeenCalled();
    });

    it('should parse JS settings file with export default and comments', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`
// GUI Settings
export default {
  // Claude CLI 실행 파일 경로
  cliPath: null,
  // 테마
  theme: "dark",
  fontSize: 16,
  debugMode: true,
  logLevel: "debug",
  terminalApp: null,
};
`);

      const result = await readSettingsFile();

      expect(result.theme).toBe('dark');
      expect(result.fontSize).toBe(16);
      expect(result.debugMode).toBe(true);
      expect(result.logLevel).toBe('debug');
    });

    it('should handle file with block comments', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`
/* Multi-line
   block comment */
export default {
  theme: "light",
  fontSize: 14,
};
`);

      const result = await readSettingsFile();
      expect(result.theme).toBe('light');
      expect(result.fontSize).toBe(14);
    });

    // Regression #7: a string value containing `//` (e.g. a WSL UNC path like
    // //wsl.localhost/...) must NOT be treated as a line comment. Previously the
    // comment stripper ate the rest of the line, JSON.parse threw, and the whole
    // settings object silently fell back to defaults — dropping the user's saved
    // hostMode ("tool-window") down to "editor-tab".
    it('should preserve settings when a string value contains // (WSL UNC path)', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`export default {
  // Claude CLI 실행 파일 경로
  cliPath: "//wsl.localhost/Ubuntu/home/yhk/.local/bin/claude",
  // 채팅을 띄우는 자리
  hostMode: "tool-window",
  theme: "dark",
};
`);

      const result = await readSettingsFile();
      expect(result.cliPath).toBe('//wsl.localhost/Ubuntu/home/yhk/.local/bin/claude');
      expect(result.hostMode).toBe('tool-window');
      expect(result.theme).toBe('dark');
    });

    // Same hazard inside a value that also contains block-comment markers.
    it('should preserve a string value containing /* */ markers', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`export default {
  terminalApp: "wt /* not a comment */ --profile",
  hostMode: "tool-window",
};
`);

      const result = await readSettingsFile();
      expect(result.terminalApp).toBe('wt /* not a comment */ --profile');
      expect(result.hostMode).toBe('tool-window');
    });

    it('should merge parsed values with defaults for missing keys', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`export default { theme: "dark" };`);

      const result = await readSettingsFile();
      expect(result.theme).toBe('dark');
      expect(result.fontSize).toBe(16); // default
      expect(result.debugMode).toBe(false); // default
    });

    it('should return defaults on parse error', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue('completely invalid content !!!');

      const result = await readSettingsFile();
      expect(result).toEqual({
        cliPath: null,
        nodePath: null,
        theme: 'system',
        fontSize: 16,
        zoomLevel: 1,
        lineHeight: null,
        chatFontFamily: null,
        chatFontFromIde: false,
        codeFontFamily: null,
        codeFontFromIde: false,
        desktopScaleMigrated: false,
        autoScrollThreshold: 80,
        wheelScrollSpeed: 1,
        softWrap: false,
        debugMode: false,
        logLevel: 'info',
        terminalApp: null,
        openFilesWith: null,
        openFilesWithCustom: null,
        hostMode: 'editor-tab',
        openSettingsAs: 'overlay',
        chatWindowing: true,
        chatPageSize: 50,
        chatMessagesPerPage: 20,
        chatPageSizeMigrated: false,
        chatLatestPages: 5,
        chatHistoryPages: 5,
        hideToolCalls: false,
        inlineVisuals: true,
        transcriptViewMode: 'normal',
        transcriptViewModeBySession: {},
        runViewPlacement: null,
        includeNestedSessions: false,
        uiDirection: 'ltr',
        uiLanguage: null,
        voice: {},
        sessionMcp: { enabled: true, areas: ['session_mgmt', 'session'] },
        useCtrlEnterToSend: false,
        composerSendShortcut: null,
        composerSendShortcutCustom: null,
        composerNewlineShortcut: null,
        composerNewlineShortcutCustom: null,
        composerFollowUpBehavior: null,
        rotateModelShortcut: null,
        rotateModelShortcutCustom: null,
        contextBadgeDisplay: "percent",
        notificationBanner: null,
        notificationSound: null,
        notificationSoundVolume: 5,
        focusInputOnEditorContext: true,
        autoResumeOnLimit: false,
        desktopSessionSync: false,
        sessionListDragDrop: false,
        allowAllCommandsByDefault: false,
        attachEditorContext: true,
        autoOpenDiffOnPermission: true,
        commitMessageInstructions: null,
        commitMessageUseClaudeMd: false,
        diffSurface: DiffSurface.IDE,
        browserDiffPresentation: BrowserDiffPresentation.NEW_TAB,
        ultracode: null,
        syncModelToDefault: true,
        generateSessionTitles: true,
        sessionTitleFromLastPrompt: true,
        copyOnSelect: false,
        dockLayout: { order: [], visible: [] },
        env: {},
        language: null,
        respectGitignoreForContext: false,
        showDiffInIde: null,
      });
    });

    it('should parse an env object from the settings file', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(
        `export default { env: { CLAUDE_CONFIG_DIR: "/home/u/.claude-work" } };`,
      );

      const result = await readSettingsFile();
      expect(result.env).toEqual({ CLAUDE_CONFIG_DIR: '/home/u/.claude-work' });
    });

    it('should handle trailing commas in JS object', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(`export default {
  theme: "dark",
  fontSize: 14,
};`);

      const result = await readSettingsFile();
      expect(result.theme).toBe('dark');
      expect(result.fontSize).toBe(14);
    });
  });

  describe('saveSettingToScope() - project scope', () => {
    beforeEach(() => {
      mockMkdir.mockResolvedValue(undefined);
      mockRename.mockResolvedValue(undefined);
      mockExistsSync.mockReturnValue(true);
    });

    // The pin on the view options menu: where a run opens by default, kept for the project.
    it('keeps the pinned run placement in the project file, and refuses a place that does not exist', async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ theme: 'dark' }));
      let written = '';
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        written = String(content);
      }) as unknown as typeof writeFile);

      const ok = await saveSettingToScope('runViewPlacement', 'center', 'project', '/proj');
      expect(ok.status).toBe('ok');
      expect(JSON.parse(written)).toEqual({ theme: 'dark', runViewPlacement: 'center' });

      const refused = await saveSettingToScope('runViewPlacement', 'sideways', 'project', '/proj');
      expect(refused.status).toBe('error');
    });

    // Resetting a key to the global value is expressed as value === null (the
    // webview's resetToGlobal). Writing the null through would leave the key in
    // the file, so it keeps counting as a project override AND wins the merge
    // with a null value — the global value never comes back (issue #344).
    it('removes the key instead of storing null', async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ uiLanguage: 'korean', theme: 'dark' }));
      let written = '';
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        written = String(content);
      }) as unknown as typeof writeFile);

      const result = await saveSettingToScope('uiLanguage', null, 'project', '/proj');

      expect(result.status).toBe('ok');
      expect(JSON.parse(written)).toEqual({ theme: 'dark' });
    });

    it('leaves the file unchanged when removing a key it does not have', async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ theme: 'dark' }));
      let written = '';
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        written = String(content);
      }) as unknown as typeof writeFile);

      const result = await saveSettingToScope('uiLanguage', null, 'project', '/proj');

      expect(result.status).toBe('ok');
      expect(JSON.parse(written)).toEqual({ theme: 'dark' });
    });

    // The value-shape checks reject null ('theme must be one of ...'), so running
    // them on a removal would make reset-to-global fail for every typed setting.
    it('removes a typed setting whose validator would reject null', async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ theme: 'dark', fontSize: 14 }));
      let written = '';
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        written = String(content);
      }) as unknown as typeof writeFile);

      const result = await saveSettingToScope('theme', null, 'project', '/proj');

      expect(result.status).toBe('ok');
      expect(JSON.parse(written)).toEqual({ fontSize: 14 });
    });

    it('still rejects an unknown key when removing', async () => {
      const result = await saveSettingToScope('unknownKey', null, 'project', '/proj');

      expect(result.status).toBe('error');
      expect(result.error).toContain('Unknown settings key');
    });
  });

  describe('readMergedSettings() - overrides', () => {
    beforeEach(() => {
      mockExistsSync.mockReturnValue(true);
    });

    function mockGlobalAndProject(global: unknown, project: unknown) {
      mockReadFile.mockImplementation((async (p: string) => {
        if (String(p).endsWith('.js')) return `export default ${JSON.stringify(global)};`;
        return JSON.stringify(project);
      }) as unknown as typeof readFile);
    }

    it('reports a project-set key as overridden and lets it win the merge', async () => {
      mockGlobalAndProject({ uiLanguage: 'english' }, { uiLanguage: 'korean' });

      const { settings, overrides } = await readMergedSettings('/proj');

      expect(settings.uiLanguage).toBe('korean');
      expect(overrides).toContain('uiLanguage');
    });

    it('does not report a key the project does not set', async () => {
      mockGlobalAndProject({ uiLanguage: 'english' }, { theme: 'dark' });

      const { settings, overrides } = await readMergedSettings('/proj');

      expect(settings.uiLanguage).toBe('english');
      expect(overrides).not.toContain('uiLanguage');
    });
  });

  describe('env merge and resolution', () => {
    beforeEach(() => {
      mockMkdir.mockResolvedValue(undefined);
      mockWriteFile.mockResolvedValue(undefined);
      mockExistsSync.mockReturnValue(true);
    });

    // global lives in ~/.claude-code-gui/settings.js, project in
    // <proj>/.claude-code-gui/settings.json — route the mock by file extension.
    function mockGlobalAndProjectEnv(globalEnv: unknown, projectEnv: unknown) {
      mockReadFile.mockImplementation((async (p: string) => {
        if (String(p).endsWith('.js')) {
          return `export default { env: ${JSON.stringify(globalEnv)} };`;
        }
        return JSON.stringify({ env: projectEnv });
      }) as unknown as typeof readFile);
    }

    it('deep-merges env: project keys override global, other global keys preserved', async () => {
      mockGlobalAndProjectEnv(
        { A: 'g', CLAUDE_CONFIG_DIR: '/global' },
        { CLAUDE_CONFIG_DIR: '/project' },
      );

      const { settings } = await readMergedSettings('/proj');
      expect(settings.env).toEqual({ A: 'g', CLAUDE_CONFIG_DIR: '/project' });
    });

    it('resolveClaudeConfigDirOverride prefers project over global', async () => {
      mockGlobalAndProjectEnv(
        { CLAUDE_CONFIG_DIR: '/global' },
        { CLAUDE_CONFIG_DIR: '/project' },
      );

      const value = await resolveClaudeConfigDirOverride('/proj');
      expect(value).toBe('/project');
    });

    it('resolveClaudeConfigDirOverride falls back to global when project has none', async () => {
      mockGlobalAndProjectEnv({ CLAUDE_CONFIG_DIR: '/global' }, {});

      const value = await resolveClaudeConfigDirOverride('/proj');
      expect(value).toBe('/global');
    });

    it('resolveClaudeConfigDirOverride returns null when no override is set', async () => {
      mockReadFile.mockImplementation((async () => `export default {};`) as unknown as typeof readFile);

      const value = await resolveClaudeConfigDirOverride();
      expect(value).toBeNull();
    });
  });

  describe('saveEnvVarToScope', () => {
    beforeEach(() => {
      mockMkdir.mockResolvedValue(undefined);
      mockRename.mockResolvedValue(undefined);
    });

    it('writes an env var into global settings', async () => {
      mockExistsSync.mockReturnValue(false);
      let written = '';
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        written = String(content);
      }) as unknown as typeof writeFile);

      const result = await saveEnvVarToScope('CLAUDE_CONFIG_DIR', '/home/u/.claude-work', 'global');

      expect(result.status).toBe('ok');
      expect(written).toContain('CLAUDE_CONFIG_DIR');
      expect(written).toContain('/home/u/.claude-work');
    });

    it('removes an env var when value is null', async () => {
      mockExistsSync.mockReturnValue(true);
      mockReadFile.mockResolvedValue(
        `export default { env: { CLAUDE_CONFIG_DIR: "/home/u/.claude-work" } };`,
      );
      let written = '';
      mockWriteFile.mockImplementation((async (_p: string, content: string) => {
        written = String(content);
      }) as unknown as typeof writeFile);

      const result = await saveEnvVarToScope('CLAUDE_CONFIG_DIR', null, 'global');

      expect(result.status).toBe('ok');
      expect(written).not.toContain('.claude-work');
    });
  });
});
