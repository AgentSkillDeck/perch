/**
 * The Den's "Make one like my pet" bridge (window.perchMyPet; src/preload/settings.ts → src/main/my-pet.ts).
 * Channel names are inlined in the preload (a sandboxed preload cannot require ../shared): keep them in step with
 * MY_PET_CH (a test checks this). Everything stays on this computer.
 */

export const MY_PET_CH = {
  choosePhoto: 'mypet:choose-photo',
  photo: 'mypet:photo',
  forgetPhoto: 'mypet:forget-photo',
  apply: 'mypet:apply',
} as const;

/** The chosen file, read by main (HEIC and other formats Chromium can't decode are converted to JPEG first). */
export type ChosenPhoto = { ok: true; bytes: Uint8Array; mime: string } | { ok: false; cancelled?: boolean; message?: string };

/** What to do with the photo when the sheet saves. */
export type PhotoMode = 'keep' | 'replace' | 'forget';

export type ApplyResult = { ok: true; id: string; message: string } | { ok: false; message: string };

export interface MyPetApi {
  /** the native file picker; the photo is read on this computer and never sent anywhere */
  choosePhoto(): Promise<ChosenPhoto | null>;
  /** this pet's kept photo as a data: URL, or null */
  photo(petId: string): Promise<string | null>;
  forgetPhoto(petId: string): Promise<boolean>;
  /** the sheet's result; `photo` is the ≤512 px JPEG the Den made (used with mode 'replace') */
  apply(request: unknown, photo: Uint8Array | null, mode: PhotoMode): Promise<ApplyResult | null>;
}

/** Longest side of the kept photo. */
export const PHOTO_SIDE = 512;
