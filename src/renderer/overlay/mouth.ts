/**
 * Where a pet holds something in its mouth (a carried fetch ball): just in front of and below the head's centre, on
 * the side it faces. Head-relative so it works for every species and size. Pure, window CSS px.
 */
export function mouthFrom(head: { x: number; y: number }, facing: number, petWidth: number): { x: number; y: number } {
  const dir = facing < 0 ? -1 : 1;
  return { x: head.x + dir * petWidth * 0.2, y: head.y + petWidth * 0.12 };
}
