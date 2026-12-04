/**
 * A falling pet's shadow on the ground below it (src/shared/fall-shadow.ts): a soft ellipse in the overlay, outside
 * the pet's canvas, so it can sit on the floor or a window top however high the pet is. One per pet.
 */
import { fallShadow } from '../../shared/fall-shadow.js';

export class FloorShadow {
  private readonly el: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'floor-shadow';
    this.el.hidden = true;
    parent.prepend(this.el); // under every pet and effect
  }

  /**
   * Feet and ground in overlay-local CSS px; `groundY` null = not falling. True while the floor shadow is showing (the
   * pet's own contact shadow should hide then).
   */
  update(feetX: number, feetY: number, groundY: number | null, petWidth: number, visible: boolean): boolean {
    const s = visible && groundY !== null ? fallShadow(groundY - feetY, petWidth) : null;
    if (!s) {
      if (!this.el.hidden) this.el.hidden = true;
      return false;
    }
    const st = this.el.style;
    st.width = `${s.width}px`;
    st.height = `${s.height}px`;
    st.transform = `translate(${feetX - s.width / 2}px, ${(groundY as number) - s.height / 2}px)`;
    st.opacity = String(s.opacity);
    this.el.hidden = false;
    return true;
  }

  remove(): void {
    this.el.remove();
  }
}
