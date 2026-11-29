import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { PermissionBanner } from '../PermissionBanner';
import type { PendingPermission } from '../../../hooks/usePendingPermissions';

// #705: what the new permission card offers for "allow for this session", and what it must NOT hand out.
//
// The boundary these cases guard: keeping "Allow all command in this session" on beyond one session is sponsor-only,
// and the card has no way to turn on anything of the kind itself. For a request the CLI keeps no rule for, the card
// only ever ASKS the shared switch (which warns, and gates the beyond-one-session part), and never answers in its place.
let mockInputMode = 'ask_before_edit';
vi.mock('../../../contexts/SessionContext', () => ({
  useSessionContext: () => ({
    inputMode: mockInputMode,
    availableModes: ['ask_before_edit'],
    setInputMode: vi.fn(),
    currentSessionId: 'session-1',
  }),
  useSessionContextOrNull: () => null,
}));

let mockAllowAll = false;
let mockConfirmOpen = false;
const mockSetAllowAll = vi.fn();
const mockRequestEnable = vi.fn(async () => true);
vi.mock('../../../contexts/AllowAllCommandsContext', () => ({
  useAllowAllCommands: () => ({
    isEnabled: () => mockAllowAll,
    setEnabled: mockSetAllowAll,
    requestEnable: mockRequestEnable,
    confirmOpen: mockConfirmOpen,
  }),
}));

vi.mock('../../../contexts/ChatStreamContext', () => ({
  useChatStreamContext: () => ({ stop: vi.fn() }),
}));

vi.mock('../../../hooks/useOpenDiffReview', () => ({
  useOpenDiffReview: () => vi.fn(async () => ({ kind: 'opened' })),
}));
vi.mock('../../../hooks/useAutoOpenDiffReview', () => ({
  useAutoOpenDiffReview: () => undefined,
}));

// The card is drawn in the desktop-style views; here that is the Normal view. `null` is the classic chat.
let mockViewMode: string | null = 'normal';
vi.mock('../message-renderers/transcriptViewMode', () => ({
  useTranscriptViewMode: () => mockViewMode,
}));

vi.mock('../../../contexts/WorkingDirContext', () => ({
  useWorkingDirOrNull: () => ({ workingDirectory: '/repo' }),
}));
vi.mock('../../../contexts/ClaudeSettingsContext', () => ({
  useClaudeHomeDir: () => '/home/me',
}));

const bash: PendingPermission = {
  controlRequestId: 'ctrl-1',
  toolName: 'Bash',
  toolUseId: 'tool-1',
  input: { command: 'ls' },
  riskLevel: 'high',
  description: 'Execute: ls',
  suppressAlwaysAllowRule: false,
};

function renderBanner(permission: PendingPermission) {
  const handlers = {
    onApprove: vi.fn(),
    onApproveForSession: vi.fn(),
    onApproveAlways: vi.fn(),
    onDeny: vi.fn(),
  };
  render(<PermissionBanner permission={permission} {...handlers} />);
  return handlers;
}

beforeEach(() => {
  mockViewMode = 'normal';
  mockInputMode = 'ask_before_edit';
  mockAllowAll = false;
  mockConfirmOpen = false;
  mockSetAllowAll.mockClear();
  mockRequestEnable.mockClear();
  mockRequestEnable.mockImplementation(async () => true);
});

describe('the new permission card — a request the CLI keeps a rule for', () => {
  it('has "Allow all Bash commands this session" behind the arrow, and it answers for the session', () => {
    const h = renderBanner(bash);
    expect(screen.getByTestId('desktop-permission-card')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('permission-more'));
    fireEvent.click(screen.getByTestId('permission-menu-session'));

    expect(h.onApproveForSession).toHaveBeenCalledTimes(1);
    expect(h.onApprove).not.toHaveBeenCalled();
    // The answer is for this session: nothing of "all sessions" is touched from here.
    expect(mockRequestEnable).not.toHaveBeenCalled();
    expect(mockSetAllowAll).not.toHaveBeenCalled();
  });
});

describe('the new permission card — a request the CLI keeps no rule for', () => {
  const suppressed: PendingPermission = { ...bash, suppressAlwaysAllowRule: true };

  it('offers no session line outside bypass mode, as the classic prompt leaves it out', () => {
    const h = renderBanner(suppressed);
    // Nothing is behind the arrow, so there is no arrow, and nothing answers for the session.
    expect(screen.queryByTestId('permission-more')).not.toBeInTheDocument();
    expect(screen.queryByTestId('permission-menu-session')).not.toBeInTheDocument();
    expect(h.onApproveForSession).not.toHaveBeenCalled();
    expect(mockRequestEnable).not.toHaveBeenCalled();
  });

  it('in bypass mode the line only asks for the switch, and allows this request once it is on', async () => {
    mockInputMode = 'bypass';
    const h = renderBanner(suppressed);

    fireEvent.click(screen.getByTestId('permission-more'));
    expect(screen.queryByTestId('permission-menu-session')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('permission-menu-enableSession'));

    await waitFor(() => expect(h.onApprove).toHaveBeenCalledTimes(1));
    // The warning (and what it switches on, sponsor gate included) is the shared switch's: asked once, set nowhere here.
    expect(mockRequestEnable).toHaveBeenCalledTimes(1);
    expect(mockSetAllowAll).not.toHaveBeenCalled();
    expect(h.onApproveForSession).not.toHaveBeenCalled();
  });

  it('allows nothing when the warning is declined', async () => {
    mockInputMode = 'bypass';
    mockRequestEnable.mockImplementation(async () => false);
    const h = renderBanner(suppressed);

    fireEvent.click(screen.getByTestId('permission-more'));
    fireEvent.click(screen.getByTestId('permission-menu-enableSession'));

    await waitFor(() => expect(mockRequestEnable).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(h.onApprove).not.toHaveBeenCalled();
    expect(h.onApproveForSession).not.toHaveBeenCalled();
    expect(h.onDeny).not.toHaveBeenCalled();
  });

  it('answers for the session once "Allow all command in this session" is already on', () => {
    mockInputMode = 'bypass';
    mockAllowAll = true;
    const h = renderBanner(suppressed);

    fireEvent.click(screen.getByTestId('permission-more'));
    expect(screen.queryByTestId('permission-menu-enableSession')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('permission-menu-session'));

    expect(h.onApproveForSession).toHaveBeenCalledTimes(1);
  });

  it('keeps Escape and Cmd+Enter from answering the card under the warning', () => {
    mockInputMode = 'bypass';
    mockConfirmOpen = true;
    const h = renderBanner(suppressed);

    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });

    expect(h.onDeny).not.toHaveBeenCalled();
    expect(h.onApprove).not.toHaveBeenCalled();
  });
});

// #761: a file in a guarded .claude folder, which a rule for the edit tools does not cover.
describe('a file in a .claude folder', () => {
  const write = (file_path: string): PendingPermission => ({ ...bash, toolName: 'Write', input: { file_path, content: 'x' } });

  it('is offered the folder on the new card', () => {
    renderBanner(write('/repo/.claude/notes.md'));
    fireEvent.click(screen.getByTestId('permission-more'));
    expect(screen.getByTestId('permission-menu-session')).toHaveTextContent('project’s .claude folder');
  });

  it('is offered the folder as the second line of the classic prompt, for both folders', () => {
    mockViewMode = null;
    renderBanner(write('/home/me/.claude/settings.json'));
    expect(screen.getByText('Yes, allow edits in your ~/.claude folder this session')).toBeInTheDocument();
    expect(screen.queryByText('Yes, allow all edits this session')).not.toBeInTheDocument();
  });

  it('keeps "all edits" for any other file', () => {
    mockViewMode = null;
    renderBanner(write('/repo/src/a.ts'));
    expect(screen.getByText('Yes, allow all edits this session')).toBeInTheDocument();
  });
});

// #777: the terminal's "don't ask again" on the classic prompt, and no session line where it would not hold.
describe('the classic prompt — keeping the answer', () => {
  const MCP = 'mcp__probe_server__echo_value';
  const NAME = 'Probe Server [echo_value]';
  const suggestions = (destination: string, ruleContent?: string) => [
    { type: 'addRules', behavior: 'allow', destination, rules: [{ toolName: MCP, ...(ruleContent && { ruleContent }) }] },
  ];
  const mcp: PendingPermission = { ...bash, toolName: MCP, input: {}, suggestions: suggestions('localSettings') };

  beforeEach(() => {
    mockViewMode = null;
  });

  it('is the third line, under the session line and worded as it is', () => {
    const h = renderBanner(mcp);
    expect(screen.getByText(`Yes, allow all ${NAME} this session`)).toBeInTheDocument();
    expect(screen.getByText(`Yes, allow all ${NAME} in this project`)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '3' });
    expect(h.onApproveAlways).toHaveBeenCalledTimes(1);
    expect(h.onDeny).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: '4' });
    expect(h.onDeny).toHaveBeenCalledTimes(1);
  });

  it('says every project where the rule is the user’s', () => {
    renderBanner({ ...mcp, suggestions: suggestions('userSettings') });
    expect(screen.getByText(`Yes, allow all ${NAME} in all projects`)).toBeInTheDocument();
  });

  // "All" of a tool would promise more than the one narrow rule that is saved.
  it('names a narrow rule itself, without "all"', () => {
    renderBanner({ ...mcp, suggestions: suggestions('localSettings', 'read:*') });
    expect(screen.getByText(`Yes, allow ${MCP}(read:*) in this project`)).toBeInTheDocument();
  });

  it('is left out where the suggestion lasts for the session only, or the CLI keeps no rule', () => {
    renderBanner({ ...mcp, suggestions: suggestions('session') });
    expect(screen.queryByText(/in this project/)).not.toBeInTheDocument();
    cleanup();
    renderBanner({ ...mcp, suppressAlwaysAllowRule: true });
    expect(screen.queryByText(/in this project/)).not.toBeInTheDocument();
  });

  it('leaves the session line out where the CLI would ask again, and "No" is then the second line', () => {
    const h = renderBanner({ ...bash, request: { decision_reason_type: 'rule' } });
    expect(screen.queryByText('Yes, allow all commands this session')).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: '2' });
    expect(h.onDeny).toHaveBeenCalledTimes(1);
    expect(h.onApproveForSession).not.toHaveBeenCalled();
  });
});

// #777: the third line of a command picks how much it keeps, on the rule's name, as the card's line does.
describe('the classic prompt — choosing the rule of a command', () => {
  const suggestions = [
    { type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'touch a' }] },
  ];
  const command: PendingPermission = { ...bash, input: { command: 'touch a' }, suggestions };
  const saved = (rule: Record<string, string>) => [
    { type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [rule] },
  ];
  const chip = () => screen.getByTestId('permission-rule-chip');

  beforeEach(() => {
    mockViewMode = null;
  });

  const untouched = (h: ReturnType<typeof renderBanner>) => {
    expect(h.onApprove).not.toHaveBeenCalled();
    expect(h.onApproveAlways).not.toHaveBeenCalled();
    expect(h.onDeny).not.toHaveBeenCalled();
  };

  it('opens the choices on the rule’s name, with a click or Enter, without answering', () => {
    const h = renderBanner(command);
    expect(chip()).toHaveTextContent('Bash(touch a)');

    fireEvent.click(chip());
    expect(screen.getByTestId('permission-rule-all')).toHaveTextContent('all Bash commands');
    fireEvent.click(screen.getByTestId('permission-rule-close'));
    fireEvent.keyDown(chip(), { key: 'Enter' });
    untouched(h);
  });

  it('answers the line with the suggested rule from its number or a press', () => {
    const h = renderBanner(command);
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.click(screen.getByText('3'));

    expect(h.onApproveAlways).toHaveBeenCalledTimes(2);
    // No rules in their place: what the CLI suggested is kept.
    expect(h.onApproveAlways).toHaveBeenLastCalledWith();
  });

  it('keeps digits, Enter and Escape in the field its own, Escape closing it alone', () => {
    const h = renderBanner(command);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('permission-rule-custom'));
    const field = screen.getByTestId('permission-rule-input');
    fireEvent.keyDown(field, { key: '4' });
    fireEvent.change(field, { target: { value: 'touch *' } });
    fireEvent.keyDown(field, { key: 'Escape' });

    expect(screen.queryByTestId('permission-rule-panel')).not.toBeInTheDocument();
    untouched(h);
  });

  it('closes what is open on an Escape from outside it, before anything is denied', () => {
    const h = renderBanner(command);
    fireEvent.click(chip());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('permission-rule-panel')).not.toBeInTheDocument();
    untouched(h);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(h.onDeny).toHaveBeenCalledTimes(1);
  });

  it('keeps a rule the person wrote', () => {
    const h = renderBanner(command);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('permission-rule-custom'));
    fireEvent.change(screen.getByTestId('permission-rule-input'), { target: { value: 'touch *' } });
    fireEvent.keyDown(screen.getByTestId('permission-rule-input'), { key: 'Enter' });
    untouched(h);

    fireEvent.keyDown(window, { key: '3' });
    expect(h.onApproveAlways).toHaveBeenCalledWith(saved({ toolName: 'Bash', ruleContent: 'touch *' }));
  });

  it('asks before keeping every command', async () => {
    const h = renderBanner(command);
    fireEvent.click(chip());
    fireEvent.click(screen.getByTestId('permission-rule-all'));
    fireEvent.keyDown(window, { key: '3' });
    expect(await screen.findByText('Always allow every Bash command?')).toBeInTheDocument();
    // The digits are the question's meanwhile.
    fireEvent.keyDown(window, { key: '1' });
    untouched(h);

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(h.onApproveAlways).toHaveBeenCalledWith(saved({ toolName: 'Bash' })));
  });

  it('draws the plain line where the CLI would ask again anyway', () => {
    renderBanner({ ...command, request: { decision_reason_type: 'rule' } });
    expect(screen.queryByTestId('permission-rule-chip')).not.toBeInTheDocument();
  });
});

describe('the new permission card — a request the CLI would ask about again', () => {
  it('offers no session line', () => {
    renderBanner({ ...bash, request: { decision_reason_type: 'subcommandResults', classifier_approvable: true } });
    expect(screen.queryByTestId('permission-menu-session')).not.toBeInTheDocument();
    expect(screen.queryByTestId('permission-more')).not.toBeInTheDocument();
  });
});
