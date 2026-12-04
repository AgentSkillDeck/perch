import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', on: vi.fn() }, BrowserWindow: class {}, ipcMain: { handle: vi.fn(), on: vi.fn() }, nativeImage: {}, clipboard: {}, ClipboardItem: class {}, dialog: {}, Notification: class {}, shell: {}, screen: {}, Menu: {} }));
import { captureRect } from '../src/main/share/index';
import { backdropOf, clipPetRegion, contentBox, framePet } from '../src/shared/vertical-clip';

describe('where the pet is in a clip', () => {
  it('matches the box main records a clip in (captureRect, roomy)', () => {
    const snap = { x: 500, y: 800, width: 150, height: 120 };
    const r = captureRect(snap, true);
    const pet = { x: snap.x - snap.width / 2 - r.x, y: snap.y - snap.height - r.y, width: snap.width, height: snap.height };
    const exact = clipPetRegion(r.width, r.height, 0);
    expect(Math.abs(exact.x - pet.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(exact.y - pet.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(exact.width - pet.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(exact.y + exact.height - (pet.y + pet.height))).toBeLessThanOrEqual(1);
  });

  it('leaves out string lights along the bottom edge, so the pet fills the frame', () => {
    const w = 110;
    const h = 101; // a 50 x 50 pet with the roomy padding
    const bg = { r: 244, g: 239, b: 230 };
    const f = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) f.set([bg.r, bg.g, bg.b, 255], i * 4);
    const dot = (x: number, y: number) => f.set([20, 120, 60, 255], (y * w + x) * 4);
    for (let y = 46; y < 94; y++) for (let x = 32; x < 78; x++) dot(x, y); // the pet
    for (let x = 0; x < w; x += 9) dot(x, 98); // lights along the bottom
    const all = contentBox([f], w, h, bg);
    const region = contentBox([f], w, h, bg, 24, clipPetRegion(w, h));
    expect(all.width).toBeGreaterThan(100);
    expect(region).toEqual({ x: 32, y: 46, width: 46, height: 48 });
    expect(framePet(region, w, h).k).toBeGreaterThan(framePet(all, w, h).k * 2);
  });

  it('takes the backdrop from the top row, shifted shade and all', () => {
    const w = 20;
    const f = new Uint8Array(w * 4 * 2);
    for (let x = 0; x < w; x++) f.set([243, 240, 229, 255], x * 4);
    f.set([0, 0, 0, 255], 4 * 3); // one odd pixel
    expect(backdropOf(f, w, { r: 1, g: 2, b: 3 })).toEqual({ r: 243, g: 240, b: 229 });
    expect(backdropOf(new Uint8Array(w * 4), w, { r: 1, g: 2, b: 3 })).toEqual({ r: 1, g: 2, b: 3 }); // transparent: fallback
  });
});
