import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { PermissionRuleFile } from '@/shared';

// #777: the allow rules of each settings file, and taking one back.
let mockScope = 'global';
vi.mock('@/contexts/ClaudeSettingsContext', () => ({
  useClaudeSettings: () => ({ scope: mockScope }),
}));
vi.mock('@/contexts/WorkingDirContext', () => ({
  useWorkingDirOrNull: () => ({ workingDirectory: '/repo' }),
}));

let mockFiles: PermissionRuleFile[] | null = [];
let mockError: string | null = null;
const deleteRule = vi.fn(async (_file: string, _rule: string) => undefined);
const asked = vi.fn((_workingDir: string | undefined) => undefined);
vi.mock('@/hooks/queries/usePermissionRules', () => ({
  usePermissionRules: (workingDir: string | undefined) => {
    asked(workingDir);
    return { files: mockFiles, error: mockError, deleting: false, deleteRule };
  },
}));

import { AllowedToolsRow } from '../AllowedTools';

const user: PermissionRuleFile = { source: 'userSettings', file: '/home/me/.claude/settings.json', allow: ['WebSearch'] };
const local: PermissionRuleFile = { source: 'localSettings', file: '/repo/.claude/settings.local.json', allow: ['Bash(ls:*)', 'mcp__a__b'] };
const shared: PermissionRuleFile = { source: 'projectSettings', file: '/repo/.claude/settings.json', allow: [] };

beforeEach(() => {
  mockScope = 'global';
  mockFiles = [user];
  mockError = null;
  deleteRule.mockClear();
  asked.mockClear();
});

describe('AllowedToolsRow', () => {
  it('asks for the user file alone on the user tab, and for the project’s files on the project tab', () => {
    render(<AllowedToolsRow />);
    expect(asked).toHaveBeenLastCalledWith(undefined);

    mockScope = 'project';
    render(<AllowedToolsRow />);
    expect(asked).toHaveBeenLastCalledWith('/repo');
  });

  it('lists each rule under the file it is in, and no file that holds none', () => {
    mockFiles = [user, shared, local];
    render(<AllowedToolsRow />);

    expect(screen.getByTestId('allowed-tools-userSettings')).toHaveTextContent('/home/me/.claude/settings.json');
    expect(screen.getByTestId('allowed-tools-localSettings')).toHaveTextContent('Bash(ls:*)');
    expect(screen.getByText('mcp__a__b')).toBeInTheDocument();
    expect(screen.queryByTestId('allowed-tools-projectSettings')).not.toBeInTheDocument();
  });

  it('puts the project’s files before the user’s', () => {
    mockFiles = [user, local];
    render(<AllowedToolsRow />);

    const groups = screen.getAllByTestId(/^allowed-tools-/).map((group) => group.dataset.testid);
    expect(groups).toEqual(['allowed-tools-localSettings', 'allowed-tools-userSettings']);
  });

  it('removes a rule only after the question is answered yes', async () => {
    mockFiles = [local];
    render(<AllowedToolsRow />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove approval for mcp__a__b' }));
    expect(screen.getByText('Delete allow rule?')).toBeInTheDocument();
    expect(deleteRule).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteRule).toHaveBeenCalledWith('/repo/.claude/settings.local.json', 'mcp__a__b'));
  });

  it('removes nothing when the question is answered no', async () => {
    render(<AllowedToolsRow />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove approval for WebSearch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByText('Delete allow rule?')).not.toBeInTheDocument());
    expect(deleteRule).not.toHaveBeenCalled();
  });

  it('says why a removal failed', async () => {
    deleteRule.mockRejectedValueOnce(new Error('refusing to overwrite the file'));
    render(<AllowedToolsRow />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove approval for WebSearch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('refusing to overwrite the file')).toBeInTheDocument();
  });

  it('says there are none only once the files have been read', () => {
    mockFiles = null;
    const { unmount } = render(<AllowedToolsRow />);
    expect(screen.queryByText(/No allow rules yet/)).not.toBeInTheDocument();
    unmount();

    mockFiles = [shared];
    render(<AllowedToolsRow />);
    expect(screen.getByText(/No allow rules yet/)).toBeInTheDocument();
  });

  it('shows a file that cannot be read instead of reporting no rules', () => {
    mockFiles = [{ ...user, allow: [], unreadable: 'Unexpected token' }];
    render(<AllowedToolsRow />);

    expect(screen.getByText('Could not read this file: Unexpected token')).toBeInTheDocument();
    expect(screen.queryByText(/No allow rules yet/)).not.toBeInTheDocument();
  });
});
