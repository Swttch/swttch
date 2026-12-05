/** A bare value dumped to the console is a debug aid, so it goes through console.debug (#723). */
import { describe, it, expect } from 'vitest';

const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../**/__tests__/**', '!../**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** `console.log` or `console.info` whose first argument is not a string literal. */
const RAW_DUMP = /console\.(log|info)\(\s*(?!['"`\s)])/;

describe('raw value dumps', () => {
  it('never print at log or info level', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);

    const found = Object.entries(sources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, index) => (RAW_DUMP.test(line) ? [`${file}:${index + 1}`] : [])),
    );

    expect(found).toEqual([]);
  });
});
