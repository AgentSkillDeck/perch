/**
 * A desk note window ("Deliver a note", src/shared/notes.ts). Draws what main sends (text only, never HTML), drags
 * itself with the pointer (main moves the window) and asks main to put it away on ✕. Nothing runs while it sits there.
 */
const api = window.perchNote;
const paper = document.getElementById('paper')!;
const text = document.getElementById('text')!;
const from = document.getElementById('from')!;
const x = document.getElementById('dismiss')!;

api.onShow((s) => {
  document.documentElement.style.setProperty('--paper', s.paper);
  document.documentElement.style.setProperty('--ink', s.ink);
  text.textContent = s.text;
  text.classList.toggle('long', s.text.length > 70 || s.text.split('\n').length > 3);
  from.textContent = s.from ? `— ${s.from} 🐾` : '';
  paper.classList.toggle('fresh', s.fresh);
  paper.hidden = false;
});

x.addEventListener('click', (e) => {
  e.stopPropagation();
  api.dismiss();
});
x.addEventListener('pointerdown', (e) => e.stopPropagation());

// drag: the window follows the pointer; main remembers where it was let go
let grab: { dx: number; dy: number; id: number; moved: boolean } | null = null;
paper.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  grab = { dx: e.screenX - window.screenX, dy: e.screenY - window.screenY, id: e.pointerId, moved: false };
  paper.setPointerCapture(e.pointerId);
  paper.classList.add('dragging');
});
paper.addEventListener('pointermove', (e) => {
  if (!grab || e.pointerId !== grab.id) return;
  const nx = e.screenX - grab.dx;
  const ny = e.screenY - grab.dy;
  if (!grab.moved && Math.abs(nx - window.screenX) < 3 && Math.abs(ny - window.screenY) < 3) return;
  grab.moved = true;
  api.move(nx, ny, false);
});
const release = (e: PointerEvent) => {
  if (!grab || e.pointerId !== grab.id) return;
  if (grab.moved) api.move(e.screenX - grab.dx, e.screenY - grab.dy, true);
  grab = null;
  paper.classList.remove('dragging');
};
paper.addEventListener('pointerup', release);
paper.addEventListener('pointercancel', release);
