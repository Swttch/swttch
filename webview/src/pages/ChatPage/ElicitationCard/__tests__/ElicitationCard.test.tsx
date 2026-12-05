import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ElicitationCard } from '..';
import { defaultValues, elicitationFields, readForm } from '../fields';

const openUrl = vi.fn(async () => {});
vi.mock('@/adapters', () => ({ getAdapter: () => ({ openUrl }) }));

// The request as CLI 2.1.334 sent it (#810).
const form = {
  subtype: 'elicitation',
  mcp_server_name: 'ask',
  message: 'Confirm migration?',
  mode: 'form',
  requested_schema: {
    type: 'object',
    required: ['name'],
    properties: {
      count: { type: 'integer', title: 'Rows', minimum: 1, default: 3 },
      name: { type: 'string', title: 'Name' },
      env: { type: 'string', title: 'Environment', enum: ['dev', 'prod'], enumNames: ['Development', 'Production'] },
      tags: { type: 'array', title: 'Tags', items: { type: 'string', enum: ['a', 'b'] } },
    },
  },
  property_order: ['name', 'count', 'env', 'tags'],
};

const card = (request: Record<string, unknown>) => {
  const onRespond = vi.fn();
  render(<ElicitationCard elicitation={{ controlRequestId: 'r', request }} onRespond={onRespond} />);
  return onRespond;
};

describe('the form of an elicitation', () => {
  it('reads the fields in the order given, with their defaults', () => {
    const fields = elicitationFields(form);
    expect(fields.map((f) => [f.name, f.kind])).toEqual([['name', 'text'], ['count', 'integer'], ['env', 'choice'], ['tags', 'choices']]);
    expect(readForm(fields, defaultValues(fields))).toEqual({ content: { count: 3 }, invalid: ['name'] });
  });

  it('refuses values outside the schema and leaves untouched optional fields out', () => {
    const fields = elicitationFields(form);
    expect(readForm(fields, { name: 'm', count: '0' }).invalid).toEqual(['count']);
    expect(readForm(fields, { name: 'm', count: '1.5' }).invalid).toEqual(['count']);
    expect(readForm(fields, { name: 'm' })).toEqual({ content: { name: 'm' }, invalid: [] });
  });
});

describe('ElicitationCard', () => {
  it('submits what was typed, and only once the required field is filled', () => {
    const onRespond = card(form);
    fireEvent.click(screen.getByTestId('elicitation-accept'));
    expect(onRespond).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: /Name/ }), { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Environment' }));
    fireEvent.click(screen.getByText('Production'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'a' }));
    fireEvent.click(screen.getByTestId('elicitation-accept'));
    expect(onRespond).toHaveBeenCalledWith('accept', { name: 'm1', count: 3, env: 'prod', tags: ['a'] });
  });

  it('declines and cancels without content', () => {
    const onRespond = card(form);
    fireEvent.click(screen.getByTestId('elicitation-decline'));
    fireEvent.click(screen.getByTestId('elicitation-cancel'));
    expect(onRespond.mock.calls).toEqual([['decline'], ['cancel']]);
  });

  it('opens the address and then accepts', async () => {
    const onRespond = card({ mcp_server_name: 'ask', message: 'Sign in', mode: 'url', url: 'https://example.com/signin' });
    fireEvent.click(screen.getByTestId('elicitation-accept'));
    await waitFor(() => expect(onRespond).toHaveBeenCalledWith('accept'));
    expect(openUrl).toHaveBeenCalledWith('https://example.com/signin');
  });

  it('opens nothing but a web address', () => {
    card({ mcp_server_name: 'ask', message: 'Run', mode: 'url', url: 'javascript:alert(1)' });
    expect(screen.getByTestId('elicitation-accept')).toBeDisabled();
  });
});
