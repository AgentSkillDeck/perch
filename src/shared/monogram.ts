/**
 * The stand-in for a pet with no rendered portrait (gallery and imported pets: resources/portraits only covers the
 * built-in species). One capital letter in a soft circle, where an <img src=""> used to show a broken image.
 */
export function petMonogram(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase() : '🐾';
}
