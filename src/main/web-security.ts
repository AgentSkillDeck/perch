/**
 * One place for every renderer's navigation policy (review M4). Installed once on `web-contents-created`, so it
 * covers the overlays, the settings window and anything created later:
 *
 *  - will-navigate: a page may only reload itself (same URL); every other navigation is cancelled
 *  - window.open / target=_blank: never opens a window; allow-listed https links go to the default browser
 *  - <webview>: never attached
 */
import { app, shell, type WebContents } from 'electron';
import { isAllowedExternalUrl } from '../shared/watch/settings-urls.js';

/** Pure: may `contents` (currently at `currentUrl`) navigate to `target`? Only the same document (a reload). */
export function navigationAllowed(currentUrl: string, target: string): boolean {
  const strip = (u: string) => u.split('#')[0];
  return strip(currentUrl) === strip(target);
}

export function guardWebContents(contents: WebContents): void {
  contents.on('will-navigate', (e, url) => {
    if (!navigationAllowed(contents.getURL(), url)) {
      console.warn('[perch] blocked navigation to', url.slice(0, 120));
      e.preventDefault();
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    else console.warn('[perch] blocked window.open to', url.slice(0, 120));
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (e) => e.preventDefault());
}

/** Call before any BrowserWindow exists. */
export function installWebContentsGuards(): void {
  app.on('web-contents-created', (_e, contents) => guardWebContents(contents));
}
