import { chmodSync, writeFileSync } from 'fs';
import { join } from 'path';

/**
 * A program that does nothing, to name in `BROWSER` for a Claude CLI the app starts (#766).
 *
 * `claude auth login` and `claude setup-token` open the sign-in page in a browser by themselves, on
 * the computer the backend runs on. Where the person looks at the page from another computer (the
 * backend on one machine, the browser on another), that opens a page nobody sees; where it is the
 * same computer, the app's own opening of the same address would make a second tab. The app opens
 * the page itself, in the browser the person is using, so the CLI is told to open nothing.
 *
 * The CLI still prints the address, which is what the app reads. It was measured on Windows that
 * the CLI calls the program `BROWSER` names instead of the default browser; on macOS and Linux it
 * is not known, and where it is ignored the only effect is the second tab.
 */
export function writeSilentBrowser(dir: string): string {
  if (process.platform === 'win32') {
    const file = join(dir, 'silent-browser.cmd');
    writeFileSync(file, '@exit /b 0\r\n');
    return file;
  }
  const file = join(dir, 'silent-browser.sh');
  writeFileSync(file, '#!/bin/sh\nexit 0\n');
  chmodSync(file, 0o755);
  return file;
}
