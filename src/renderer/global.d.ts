import type { OverlayApi, SettingsApi } from '../shared/ipc.js';
import type { PopoverApi } from '../shared/popover.js';
import type { NoteApi } from '../shared/notes.js';
import type { UpdatesApi } from '../shared/updates.js';
import type { ScrapbookApi } from '../shared/scrapbook.js';
import type { GalleryApi } from '../shared/pet-gallery.js';
import type { WardrobeApi } from '../shared/wardrobe.js';
import type { MyPetApi } from '../shared/my-pet/api.js';
import type { AgentHooksApi } from '../shared/agent-hooks.js';

declare global {
  interface Window {
    perch: OverlayApi;
    perchSettings: SettingsApi;
    perchMenu: PopoverApi;
    /** a desk note window ("Deliver a note", src/main/note-windows.ts) */
    perchNote: NoteApi;
    /** Auto-update API (Den About pane, popover banner). docs/integration/autoupdate.md */
    perchUpdates: UpdatesApi;
    /** The Den's Scrapbook pane: captures, milestones and the year card (src/main/share) */
    perchScrapbook: ScrapbookApi;
    /** Den › Gallery and Import Shimeji (src/main/pet-gallery-ipc.ts) */
    perchGallery: GalleryApi;
    /** Den › Wardrobe: supporter tick and Ko-fi link (src/main/wardrobe.ts) */
    perchWardrobe?: WardrobeApi;
    /** Den › Pets › Make one like my pet: photo picker, kept photo, save (src/main/my-pet.ts) */
    perchMyPet?: MyPetApi;
    /** Den › Coding agents › Answer from Perch: the opt-in Claude Code hooks (src/main/agents/hooks-feature.ts) */
    perchAgentHooks?: AgentHooksApi;
  }
}

export {};
