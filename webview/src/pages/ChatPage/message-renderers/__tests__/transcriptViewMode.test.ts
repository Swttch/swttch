import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { SettingKey } from '@/types/settings';

const { mockSettings, mockSession, mockSessionView } = vi.hoisted(() => ({
  mockSettings: vi.fn(),
  mockSession: vi.fn(),
  mockSessionView: vi.fn(),
}));
vi.mock('@/contexts/SettingsContext', () => ({ useSettingsOrNull: mockSettings }));
vi.mock('@/contexts/SessionContext', () => ({ useSessionContextOrNull: mockSession }));
vi.mock('@/contexts/SessionViewContext', () => ({ useSessionViewOrNull: mockSessionView }));

import { useTranscriptViewMode } from '../transcriptViewMode';

function settingsWith(values: Record<string, unknown>) {
  mockSettings.mockReturnValue({ settings: values });
}

/** A default that was never chosen is Normal; Classic is a choice like the others. */
describe('useTranscriptViewMode', () => {
  beforeEach(() => {
    mockSession.mockReturnValue({ currentSessionId: 's1' });
    mockSessionView.mockReturnValue(null);
  });

  it('draws the classic chat without a settings provider', () => {
    mockSettings.mockReturnValue(null);
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBeNull();
  });

  it('is Normal when the default was never chosen', () => {
    settingsWith({});
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBe('normal');
    settingsWith({ [SettingKey.TRANSCRIPT_VIEW_MODE]: null });
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBe('normal');
  });

  it('follows a default that was chosen, Classic included', () => {
    settingsWith({ [SettingKey.TRANSCRIPT_VIEW_MODE]: 'verbose' });
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBe('verbose');
    settingsWith({ [SettingKey.TRANSCRIPT_VIEW_MODE]: 'classic' });
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBeNull();
  });

  // The view a session is in is kept apart from the settings, which only say what it starts in (#777).
  it('draws the view the session is in, whatever the default says', () => {
    settingsWith({ [SettingKey.TRANSCRIPT_VIEW_MODE]: 'verbose' });
    mockSessionView.mockReturnValue({ view: 'classic' });
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBeNull();

    settingsWith({ [SettingKey.TRANSCRIPT_VIEW_MODE]: 'classic' });
    mockSessionView.mockReturnValue({ view: 'thinking' });
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBe('thinking');
  });

  it('draws the default while the session view is being asked for', () => {
    settingsWith({ [SettingKey.TRANSCRIPT_VIEW_MODE]: 'verbose' });
    mockSessionView.mockReturnValue({ view: undefined });
    expect(renderHook(() => useTranscriptViewMode()).result.current).toBe('verbose');
  });
});
