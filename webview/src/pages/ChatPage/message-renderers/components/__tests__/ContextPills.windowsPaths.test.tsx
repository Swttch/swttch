import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ContextPills } from '../ContextPills';
import { ContextType, type Context } from '../../../../../types';

vi.mock('@/utils/openChatFile', () => ({ openChatFile: vi.fn() }));

// A path from the Windows file window is written with backslashes.
describe('ContextPills with Windows paths', () => {
  it('names a file, not the whole path', () => {
    render(<ContextPills context={[{ type: ContextType.File, path: 'C:\\work\\영수증.txt' } as Context]} />);

    expect(screen.getByText('영수증.txt')).toBeTruthy();
  });

  it('names a folder with a slash after it', () => {
    render(<ContextPills context={[{ type: ContextType.File, path: 'C:\\work\\reports\\' } as Context]} />);

    expect(screen.getByText('reports/')).toBeTruthy();
  });
});
