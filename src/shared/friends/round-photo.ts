/**
 * The visit prompt shows a card's photo small and round (src/main/friends.ts). Pure: works on the square 32-bit
 * bitmap nativeImage gives back (BGRA or RGBA; alpha is the fourth byte either way).
 */

/** Pixels outside the circle become fully transparent, with a one-pixel soft edge. Every channel is scaled, so it is
 * right for premultiplied bitmaps too. Mutates and returns `buf`; a buffer of the wrong length is returned untouched. */
export function roundBitmap(buf: Uint8Array, side: number): Uint8Array {
  if (side < 1 || buf.length !== side * side * 4) return buf;
  const r = side / 2;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r);
      const k = Math.max(0, Math.min(1, r - d + 0.5));
      if (k >= 1) continue;
      const i = (y * side + x) * 4;
      for (let c = 0; c < 4; c++) buf[i + c] = Math.round(buf[i + c] * k);
    }
  }
  return buf;
}
