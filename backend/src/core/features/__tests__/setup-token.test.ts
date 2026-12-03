import { describe, it, expect } from 'vitest';
import { extractSetupToken } from '../setup-token';

// Shaped like the real thing: sk-ant-oat01- and 95 URL-safe characters, 108 in all.
const TOKEN = 'sk-ant-oat01-' + 'aB3_-xYz9'.repeat(11).slice(0, 95);

describe('extractSetupToken (#766)', () => {
  it('has the length a real token has, so the samples below mean something', () => {
    expect(TOKEN).toHaveLength(108);
  });

  it('stops at the escape sequence that separates the token from the line after it', () => {
    // The terminal writes the next line after a cursor move, not after a space. Dropping the
    // escapes before searching glued "Store" onto the token and made it 113 characters long.
    const raw =
      '\x1b[32m✓ Long-lived authentication token created successfully!\x1b[39m\r\n\r\n' +
      ' Your OAuth token (valid for 1 year):\r\n' +
      TOKEN +
      '\x1b[2;1HStore this token securely. You won\'t be able to see it again.';
    expect(extractSetupToken(raw)).toBe(TOKEN);
  });

  it('stops at a line break', () => {
    expect(extractSetupToken(`token:\r\n${TOKEN}\r\nStore this token securely`)).toBe(TOKEN);
  });

  it('reads a token a Windows terminal redrew without sending the characters it already showed', () => {
    // The first draw puts the whole token on screen. The redraw then sends "sk-ant-", moves the
    // cursor one column over the "o" it already shows, and sends the rest.
    const raw =
      'Your OAuth token:\r\n' +
      TOKEN +
      '\x1b[2;1Hsk-ant-\x1b[1C' +
      TOKEN.slice('sk-ant-o'.length) +
      '\x1b[4;2HStore this token securely.';
    expect(extractSetupToken(raw)).toBe(TOKEN);
  });

  it('waits while the token may still be arriving', () => {
    expect(extractSetupToken(`Your OAuth token:\r\n${TOKEN.slice(0, 60)}`)).toBeNull();
    // Complete but nothing has followed it yet: it could still be one chunk short.
    expect(extractSetupToken(`Your OAuth token:\r\n${TOKEN}`)).toBeNull();
  });

  it('finds nothing in the screens that come before the token', () => {
    expect(extractSetupToken('Welcome to Claude Code v2.1.177\r\nOpening browser to sign in…')).toBeNull();
    expect(extractSetupToken('')).toBeNull();
  });
});
