import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { AccountListItem } from '@/shared';

const { mockDisconnect } = vi.hoisted(() => ({ mockDisconnect: vi.fn() }));
let projectAccount: { accountId: string; createdAt: number } | null = null;
let workingDirectory: string | null = '/work/a';

vi.mock('@/hooks/queries/useProjectAccount', () => ({
  useProjectAccount: () => ({ projectAccount, workingDirectory, disconnect: mockDisconnect }),
}));
vi.mock('../AccountSwitcher/ProjectAccountDialog', () => ({
  ProjectAccountDialog: ({ account }: { account: { id: string } }) => <div>pin-dialog:{account.id}</div>,
}));

import { ProjectPinButton, ProjectPinProvider } from '../AccountSwitcher/ProjectPin';

function acc(id: string): AccountListItem {
  return {
    id, emailAddress: `${id}@x.com`, displayName: null, organizationName: null,
    subscriptionType: 'team', authMethod: 'claudeai', createdAt: 1, updatedAt: 2,
    usageCached: null, usageCachedAt: 0, active: false,
  };
}

describe('ProjectPinButton (#766)', () => {
  beforeEach(() => {
    mockDisconnect.mockReset();
    projectAccount = null;
    workingDirectory = '/work/a';
  });

  it('draws nothing outside a provider, so a screen that does not offer pinning shows no pin', () => {
    const { container } = render(<ProjectPinButton account={acc('acc-1')} />);
    expect(container.firstChild).toBeNull();
  });

  it('draws nothing where no project is open', () => {
    workingDirectory = null;
    const { container } = render(
      <ProjectPinProvider>
        <ProjectPinButton account={acc('acc-1')} />
      </ProjectPinProvider>,
    );
    expect(container.querySelector('button')).toBeNull();
  });

  it('is always drawn: pressed state follows the pin, and pressing an outline pin opens the dialog for that row', () => {
    projectAccount = { accountId: 'acc-2', createdAt: 1 };
    render(
      <ProjectPinProvider>
        <ProjectPinButton account={acc('acc-1')} />
        <ProjectPinButton account={acc('acc-2')} />
      </ProjectPinProvider>,
    );
    expect(screen.getByLabelText('Use only for this project')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('Stop using only for this project')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByLabelText('Use only for this project'));
    expect(screen.getByText('pin-dialog:acc-1')).toBeInTheDocument();
  });

  it('does not let the press reach the row it sits beside', () => {
    const onRowClick = vi.fn();
    render(
      <ProjectPinProvider>
        <div onClick={onRowClick}>
          <ProjectPinButton account={acc('acc-1')} />
        </div>
      </ProjectPinProvider>,
    );
    fireEvent.click(screen.getByLabelText('Use only for this project'));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('tells a menu that it was pressed, so the menu can close', () => {
    const onActivate = vi.fn();
    render(
      <ProjectPinProvider>
        <ProjectPinButton account={acc('acc-1')} onActivate={onActivate} />
      </ProjectPinProvider>,
    );
    fireEvent.click(screen.getByLabelText('Use only for this project'));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });
});
