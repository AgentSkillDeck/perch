/**
 * Serves the picked sound clips (resources/sounds, see resources/sounds/CREDITS.md) to the overlay as
 * perch-sound://clips/<species>/<file>. Read-only, path-traversal safe, audio files and the manifest only.
 */
import { app, protocol } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { SOUND_SCHEME } from '../shared/ipc.js';
import { safeJoin } from './packs.js';

const MIME: Record<string, string> = { '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.json': 'application/json' };

export function soundsDir(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'sounds') : path.join(app.getAppPath(), 'resources', 'sounds');
}

/** Call once before app.whenReady(). */
export function registerSoundScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SOUND_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
}

/** Call after app.whenReady(). */
export function registerSoundProtocol(): void {
  const root = soundsDir();
  protocol.handle(SOUND_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'clips') return new Response('not found', { status: 404 });
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (rel.startsWith('_candidates/') || rel === 'preview.html') return new Response('forbidden', { status: 403 });
      const file = safeJoin(root, rel);
      if (!file) return new Response('forbidden', { status: 403 });
      const ext = path.extname(file).toLowerCase();
      if (!(ext in MIME)) return new Response('forbidden', { status: 403 });
      const data = await fs.readFile(file);
      return new Response(data, { status: 200, headers: { 'content-type': MIME[ext], 'cache-control': 'max-age=3600' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}
