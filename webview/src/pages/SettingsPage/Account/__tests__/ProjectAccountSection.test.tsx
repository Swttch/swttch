import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockDisconnect } = vi.hoisted(() => ({ mockDisconnect: vi.fn() }));
let projectAccount: { name: string; createdAt: number } | null = null;
let workingDirectory: string | null = '/work/a';

vi.mock('@/hooks/queries/useProjectAccount', () => ({
  useProjectAccount: () => ({ projectAccount, workingDirectory, disconnect: mockDisconnect }),
}));
vi.mock('@/pages/ChatPage/SessionHeader/AccountSwitcher/ProjectAccountDialog', () => ({
  ProjectAccountDialog: () => <div>project-account-dialog</div>,
}));

import { ProjectAccountSection } from '../ProjectAccountSection';

describe('ProjectAccountSection (#766)', () => {
  beforeEach(() => {
    mockDisconnect.mockReset();
    projectAccount = null;
    workingDirectory = '/work/a';
  });

  it('renders nothing where no project is open', () => {
    workingDirectory = null;
    const { container } = render(<ProjectAccountSection />);
    expect(container.firstChild).toBeNull();
  });

  it('offers only to connect an account while the project has none', () => {
    render(<ProjectAccountSection />);
    expect(screen.getByText('Connect an account for this project…')).toBeInTheDocument();
    expect(screen.queryByText("Disconnect this project's account")).toBeNull();
  });

  it('opens the connect dialog', () => {
    render(<ProjectAccountSection />);
    fireEvent.click(screen.getByText('Connect an account for this project…'));
    expect(screen.getByText('project-account-dialog')).toBeInTheDocument();
  });

  it('names the account and lets the user reconnect or disconnect it', async () => {
    projectAccount = { name: 'Work', createdAt: 1 };
    mockDisconnect.mockResolvedValue(undefined);
    render(<ProjectAccountSection />);
    expect(screen.getByText('Work')).toBeInTheDocument();
    expect(screen.getByText('This project only')).toBeInTheDocument();
    expect(screen.getByText("Reconnect this project's account…")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Disconnect this project's account"));
    await waitFor(() => expect(mockDisconnect).toHaveBeenCalledTimes(1));
  });
});
