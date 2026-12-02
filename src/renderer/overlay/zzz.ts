/**
 * Where the sleeping pet's "z Z Z" sits (pure, unit-tested in tests/zzz-anchor.test.ts).
 *
 * The Zzz used to be placed by CSS at 70 % / -10 % of the pet box. Since the stage grows to fit flips and lying poses
 * (pets/stage.ts) that put it well above a sleeping pet. Now it hangs off the projected top of the head (the head
 * group's bounding box, ears included, PetStage.headTopPx): the first z just above it and a little to the side the pet
 * faces, the ladder rising away from the head on that side.
 *
 * Asleep draws no frames, so this is a static DOM image: placed by the frames of the sleep settle window, then left.
 */

/** gap between the head top and the bottom of the first z, CSS px */
export const ZZZ_GAP_PX = 6;
/** the first z starts this far to the facing side of the head top */
export const ZZZ_SIDE_PX = 4;
/** the first z's glyph box (14 px bold, scaled 0.6 by the ladder) */
export const ZZZ_GLYPH_PX = 14;

export interface ZzzRung {
  x: number;
  y: number;
  s: number;
  o: number;
}

/** small at the bottom, bigger and fainter as they rise; x grows towards the facing side */
export const ZZZ_LADDER: readonly ZzzRung[] = [
  { x: 0, y: 0, s: 0.6, o: 0.9 },
  { x: 7, y: -13, s: 1.0, o: 0.8 },
  { x: 15, y: -30, s: 1.5, o: 0.65 },
];

export interface ZzzPlacement {
  /** the #zzz box's top-left, CSS px relative to the pet box (its spans sit at 0,0 and are moved by the rungs) */
  left: number;
  top: number;
  rungs: ZzzRung[];
  /** the first z's bottom-centre, CSS px relative to the pet box (what the tests check against the head) */
  base: { x: number; y: number };
}

/**
 * @param headTop the projected top of the head, CSS px relative to the pet box's top-left
 * @param facing 1 = facing right
 */
export function zzzPlacement(headTop: { x: number; y: number }, facing: 1 | -1): ZzzPlacement {
  const glyphW = ZZZ_GLYPH_PX * 0.7 * ZZZ_LADDER[0].s;
  const glyphH = ZZZ_GLYPH_PX;
  // spans scale about their centre: the first z's visible bottom is ~(1 - s)/2 of the glyph box above the box bottom
  const shrink = ((1 - ZZZ_LADDER[0].s) / 2) * glyphH;
  const baseX = headTop.x + facing * (ZZZ_SIDE_PX + glyphW / 2);
  const baseY = headTop.y - ZZZ_GAP_PX;
  const left = baseX - (ZZZ_GLYPH_PX * 0.7) / 2;
  const top = baseY - glyphH + shrink;
  return {
    left,
    top,
    rungs: ZZZ_LADDER.map((r) => ({ ...r, x: facing * r.x })),
    base: { x: baseX, y: baseY },
  };
}
