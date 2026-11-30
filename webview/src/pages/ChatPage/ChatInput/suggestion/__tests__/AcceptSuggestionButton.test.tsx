import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AcceptSuggestionButton } from '../AcceptSuggestionButton';

describe('AcceptSuggestionButton', () => {
  it('is an icon with a name, drawn the way its composer asks', () => {
    const { getByRole } = render(<AcceptSuggestionButton onAccept={() => {}} className="ng-icon-button" />);

    const button = getByRole('button', { name: 'Accept' });
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button).toHaveClass('ng-icon-button');
  });

  it('takes the suggestion without taking the focus from the input', () => {
    const onAccept = vi.fn();
    const { getByRole } = render(<AcceptSuggestionButton onAccept={onAccept} className="" />);
    const button = getByRole('button', { name: 'Accept' });

    // false: the default of the press, moving the focus, was prevented.
    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);

    expect(onAccept).toHaveBeenCalledTimes(1);
  });
});
