import { describe, expect, it } from 'vitest';
import { type PetProfile } from '../../src/shared/my-pet/profile.js';
import { defaultSettings } from '../../src/shared/settings.js';
import { adoptPet } from '../../src/shared/household/pets-actions.js';
import { mulberry32 } from '../helpers/rng.js';

const PROFILE: PetProfile = { memorial: true, dials: { energy: 0.2, cuddly: 0.9, cheeky: 0.7 }, memories: { toy: 'sock', food: 'tuna', spot: '', things: ['stole socks'] } };

describe('"Make one like my pet": changing the kind of a remembered pet', () => {
  const rng = mulberry32(7);

  it('the profile moves to the new pet; the copy in Bring back is a plain pet (one Remember them card, not two)', () => {
    const made = adoptPet(defaultSettings(), { target: 'new', species: 'cat', name: 'Sock', color: null, profile: PROFILE, halo: true }, 1000, rng);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const edited = adoptPet(made.settings, { target: made.id, species: 'dog', name: 'Sock', color: null, profile: PROFILE, halo: true }, 2000, rng);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.replaced).toBe(made.id);
    const remembered = [...edited.settings.pets, ...edited.settings.petsAway].filter((p) => p.profile?.memorial);
    expect(remembered.map((p) => p.id)).toEqual([edited.id]);
    const away = edited.settings.petsAway.find((p) => p.id === made.id)!;
    expect(away.profile).toBeUndefined();
    expect(away.wear?.head).toBeUndefined();
    expect(edited.settings.pets.find((p) => p.id === edited.id)).toMatchObject({ species: 'dog', profile: PROFILE, wear: { head: 'halo' } });
  });

  it('turning an ordinary pet into them leaves that pet in Bring back as it was', () => {
    const s = defaultSettings();
    const before = s.pets[0];
    const r = adoptPet(s, { target: before.id, species: 'dog', name: 'Rex', color: null, profile: PROFILE, halo: false }, 1000, rng);
    expect(r.ok && r.settings.petsAway[0]).toEqual(before);
  });
});
