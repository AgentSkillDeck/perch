import { describe, expect, it } from 'vitest';
import { dialTowards, gentleFor, personalityFor, sanitizeDials, sanitizePetProfile, THINGS_MAX, type PetProfile } from '../../src/shared/my-pet/profile.js';
import { defaultSettings, migrate, sanitizePetInstance, sanitizeSettings } from '../../src/shared/settings.js';
import { adoptPet, applyPetsAction, parseAdoptRequest, parsePetsAction } from '../../src/shared/household/pets-actions.js';
import { buildCard, bytesToBase64, parseCard, serializeCard, CARD_MAX_BYTES, PHOTO_MAX_BYTES } from '../../src/shared/friends/card.js';
import { chooseBehaviour, emptyMemory, scoreBehaviour, type ChooserCtx } from '../../src/shared/behaviour/chooser.js';
import { getSpecies } from '../../src/shared/species/index.js';
import { defaultBudget } from '../../src/shared/behaviour/budget.js';
import { route, defaultInteractionState } from '../../src/shared/behaviour/interactions.js';
import { isWearable, defaultWardrobe, getAccessory } from '../../src/shared/wardrobe.js';
import { mulberry32 } from '../helpers/rng.js';

const MEM = { toy: 'squeaky duck', food: 'roast chicken', spot: 'windowsill', things: ['stole socks', 'sang at 5am'] };
const PROFILE: PetProfile = { memorial: true, dials: { energy: 0.2, cuddly: 0.9, cheeky: 0.7 }, memories: MEM };

describe('profile: settings sanitising', () => {
  it('keeps a clean profile on the pet through sanitize, migrate and a round trip', () => {
    const pet = { id: 'p_000000', species: 'dog', color: { custom: { body: '#d6803a' } }, name: 'Rex', size: null, position: null, addedAt: 0, profile: PROFILE };
    expect(sanitizePetInstance(pet)?.profile).toEqual(PROFILE);
    const s = migrate({ ...defaultSettings(), pets: [pet] });
    expect(s.pets[0].profile).toEqual(PROFILE);
    expect(sanitizeSettings(JSON.parse(JSON.stringify(s))).pets[0].profile).toEqual(PROFILE);
    // an older file (no profile anywhere) is unchanged: absence means an ordinary pet
    expect('profile' in migrate(defaultSettings()).pets[0]).toBe(false);
  });

  it('cleans every field: caps, control characters, braces, duplicates, bad dials', () => {
    const p = sanitizePetProfile({
      memorial: 'yes',
      dials: { energy: 7, cuddly: -1, cheeky: 'x', extra: 1 },
      memories: { toy: `ball\u0000‮{name}${'x'.repeat(80)}`, food: 42, spot: '  the  sofa ', things: ['stole socks', 'Stole socks', '', ...Array.from({ length: 20 }, (_, i) => `thing ${i}`)], other: 'x' },
      photo: 'data:...',
    })!;
    expect(p.memorial).toBe(false);
    expect(p.dials).toEqual({ energy: 1, cuddly: 0, cheeky: 0.5 });
    expect(p.memories.toy.length).toBeLessThanOrEqual(32);
    expect(p.memories.toy).not.toMatch(/[{}\u0000‮]/);
    expect(p.memories.food).toBe('');
    expect(p.memories.spot).toBe('the sofa');
    expect(p.memories.things).toHaveLength(THINGS_MAX);
    expect(p.memories.things.filter((t) => t.toLowerCase() === 'stole socks')).toHaveLength(1);
    expect(Object.keys(p).sort()).toEqual(['dials', 'memorial', 'memories']); // no photo, no unknown keys
  });

  it('an empty profile is no profile; centred dials are no dials', () => {
    expect(sanitizePetProfile({})).toBeNull();
    expect(sanitizePetProfile({ memorial: false, dials: { energy: 0.5, cuddly: 0.5, cheeky: 0.5 }, memories: { toy: ' ' } })).toBeNull();
    expect(sanitizePetProfile(null)).toBeNull();
    expect(sanitizePetProfile([1])).toBeNull();
    expect(sanitizeDials({ energy: 0.52 })).toBeNull();
    expect(sanitizePetProfile({ memorial: true })).toEqual({ memorial: true, dials: null, memories: { toy: '', food: '', spot: '', things: [] } });
  });
});

describe('profile: trait mapping onto the behaviour chooser', () => {
  const dog = getSpecies('dog')!;

  it('the middle is the species; the ends move towards the floor or ceiling', () => {
    expect(dialTowards(0.6, 0.5)).toBe(0.6);
    expect(dialTowards(0.6, 1)).toBeCloseTo(0.97, 5);
    expect(dialTowards(0.6, 0)).toBeCloseTo(0.03, 5);
    expect(dialTowards(0.6, 0.75)).toBeCloseTo(0.785, 3);
    expect(personalityFor(dog.personality, null)).toBe(dog.personality);
    expect(personalityFor(dog.personality, { memorial: false, dials: null, memories: MEM })).toBe(dog.personality);
  });

  it('Energy sets energetic and lazy; Cuddly sets sociable; Cheeky sets silly and nudges bold; curious stays', () => {
    const sleepy = personalityFor(dog.personality, { ...PROFILE, dials: { energy: 0, cuddly: 0.5, cheeky: 0.5 } });
    expect(sleepy.energetic).toBeLessThan(0.1);
    expect(sleepy.lazy).toBeGreaterThan(0.9);
    expect(sleepy.sociable).toBe(dog.personality.sociable);
    const velcro = personalityFor(dog.personality, { ...PROFILE, dials: { energy: 0.5, cuddly: 1, cheeky: 0.5 } });
    expect(velcro.sociable).toBeGreaterThan(0.96);
    const angel = personalityFor(dog.personality, { ...PROFILE, dials: { energy: 0.5, cuddly: 0.5, cheeky: 0 } });
    expect(angel.silly).toBeLessThan(0.1);
    expect(angel.bold).toBeLessThan(dog.personality.bold);
    expect(angel.bold).toBeGreaterThan(0.2); // only half way
    expect(angel.curious).toBe(dog.personality.curious);
    for (const p of [sleepy, velcro, angel]) for (const v of Object.values(p)) expect(v >= 0 && v <= 1).toBe(true);
  });

  it('the chooser weighs the mapped traits: a sleepy dog splooting more, a zoomy one wandering more', () => {
    const ctx = (personality: ChooserCtx['personality']): ChooserCtx => ({
      now: Date.UTC(2026, 5, 1, 12),
      needs: { tiredness: 0.5, boredom: 0.5, affection: 0.5, curiosity: 0.5 },
      mood: 'content',
      personality,
      travelAllowed: true,
      reducedMotion: false,
      mischief: false,
      cursorOnDisplay: true,
      awakeMs: 0,
      activity: 'present',
      budget: defaultBudget(0),
      flavour: {},
    });
    const score = (id: string, energy: number) => {
      const p = personalityFor(dog.personality, { memorial: false, dials: { energy, cuddly: 0.5, cheeky: 0.5 }, memories: MEM });
      const def = dog.behaviours.find((b) => b.id === id)!;
      return scoreBehaviour(def, dog, ctx(p), emptyMemory(), () => 0.5);
    };
    expect(score('sploot', 0)).toBeGreaterThan(score('sploot', 1) * 2);
    expect(score('wander', 1)).toBeGreaterThan(score('wander', 0));
    // and over many picks
    const count = (energy: number, id: string) => {
      const rng = mulberry32(11);
      const p = personalityFor(dog.personality, { memorial: false, dials: { energy, cuddly: 0.5, cheeky: 0.5 }, memories: MEM });
      let n = 0;
      for (let i = 0; i < 1500; i++) if (chooseBehaviour(dog, ctx(p), emptyMemory(), rng).def.id === id) n++;
      return n;
    };
    expect(count(0, 'sploot')).toBeGreaterThan(count(1, 'sploot'));
  });
});

describe('memorial: gentle bonks', () => {
  it('a memorial pet is always gentle: the bonk ladder stops at level 2, no dizzy, no faint', () => {
    expect(gentleFor(false, PROFILE)).toBe(true);
    expect(gentleFor(false, { ...PROFILE, memorial: false })).toBe(false);
    expect(gentleFor(true, null)).toBe(true);
    const ladder = (gentle: boolean) => {
      let st = defaultInteractionState();
      const reactions: string[] = [];
      for (let i = 0; i < 12; i++) {
        const r = route(st, { kind: 'tap' } as Parameters<typeof route>[1], 1000 + i * 300, { gentle, reducedMotion: false }, () => 0.5);
        st = r.state;
        if (r.out.reaction) reactions.push(r.out.reaction);
      }
      return reactions;
    };
    expect(ladder(false)).toContain('bonk5'); // an ordinary pet faints at the top of the ladder
    const memorial = ladder(gentleFor(false, PROFILE));
    expect(memorial.some((a) => /bonk[345]/.test(a))).toBe(false);
  });

  it('the little halo is a keepsake: always wearable, never gifted', () => {
    expect(getAccessory('halo')?.set).toBe('keepsake');
    expect(isWearable(defaultWardrobe(), 'halo')).toBe(true);
  });
});

describe('"Make one like my pet": adopt', () => {
  const base = defaultSettings();
  const rng = mulberry32(5);

  it('adds a new pet with name, colour, profile and halo in one step', () => {
    const r = adoptPet(base, { target: 'new', species: 'dog', name: 'Rex', color: { custom: { body: '#d6803a', belly: '#f6e4c8' } }, profile: PROFILE, halo: true }, 1000, rng);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.settings.pets.find((x) => x.id === r.id)!;
    expect(r.settings.pets).toHaveLength(2);
    expect(p).toMatchObject({ species: 'dog', name: 'Rex', color: { custom: { body: '#d6803a', belly: '#f6e4c8' } }, profile: PROFILE, wear: { head: 'halo' } });
  });

  it('turns an existing pet into them: same species in place, a different species swaps (the old one goes to Bring back)', () => {
    const same = adoptPet(base, { target: 'p_000000', species: 'cat', name: 'Mochi', color: null, profile: { ...PROFILE, memorial: false }, halo: false }, 1000, rng);
    expect(same.ok && same.id).toBe('p_000000');
    expect(same.ok && same.settings.pets[0].name).toBe('Mochi');
    const swap = adoptPet(base, { target: 'p_000000', species: 'dog', name: 'Rex', color: null, profile: PROFILE, halo: false }, 1000, rng);
    expect(swap.ok).toBe(true);
    if (!swap.ok) return;
    expect(swap.replaced).toBe('p_000000');
    expect(swap.settings.pets).toHaveLength(1);
    expect(swap.settings.pets[0].species).toBe('dog');
    expect(swap.settings.petId).toBe('dog'); // the lead mirrors
    expect(swap.settings.petsAway[0].id).toBe('p_000000');
  });

  it('respects the household cap and unknown targets; taking the halo off', () => {
    const two = adoptPet(base, { target: 'new', species: 'dog', name: '', color: null, profile: null, halo: false }, 1, rng);
    expect(two.ok).toBe(true);
    if (!two.ok) return;
    // fill the household to the cap of four, then a fifth is refused
    let full = two.settings;
    for (const species of ['frog', 'duck']) {
      const n = adoptPet(full, { target: 'new', species, name: '', color: null, profile: null, halo: false }, 1, rng);
      expect(n.ok).toBe(true);
      if (n.ok) full = n.settings;
    }
    expect(full.pets).toHaveLength(4);
    expect(adoptPet(full, { target: 'new', species: 'cat', name: '', color: null, profile: null, halo: false }, 1, rng)).toEqual({ ok: false, reason: 'cap' });
    expect(adoptPet(base, { target: 'p_zzzzzz', species: 'cat', name: '', color: null, profile: null, halo: false }, 1, rng)).toEqual({ ok: false, reason: 'unknown' });
    const on = adoptPet(base, { target: 'p_000000', species: 'cat', name: '', color: null, profile: PROFILE, halo: true }, 1, rng);
    const off = on.ok ? adoptPet(on.settings, { target: 'p_000000', species: 'cat', name: '', color: null, profile: null, halo: false }, 1, rng) : null;
    expect(off?.ok && off.settings.pets[0].wear).toBeUndefined();
    expect(off?.ok && off.settings.pets[0].profile).toBeUndefined();
  });

  it('parses only a sane payload', () => {
    expect(parseAdoptRequest({ target: 'new', species: 'dog', name: 'Rex!!<>', color: { custom: { body: '#AABBCC' } }, profile: PROFILE, halo: 1 })).toEqual({ target: 'new', species: 'dog', name: 'Rex', color: { custom: { body: '#aabbcc' } }, profile: PROFILE, halo: false });
    expect(parseAdoptRequest({ target: '../x', species: 'dog' })).toBeNull();
    expect(parseAdoptRequest({ target: 'new', species: 'unicorn' })).toBeNull();
    expect(parseAdoptRequest({ target: 'new', species: 'dog', color: { custom: { body: 'red' } } })).toBeNull();
    expect(parseAdoptRequest('x')).toBeNull();
  });

  it('pets:update carries a profile (null clears it)', () => {
    expect(parsePetsAction('pets:update', { id: 'p_000000', profile: PROFILE })).toEqual({ type: 'update', id: 'p_000000', profile: PROFILE });
    expect(parsePetsAction('pets:update', { id: 'p_000000', profile: 'x' })).toBeNull();
    const r = applyPetsAction(base, { type: 'update', id: 'p_000000', profile: PROFILE }, 1, rng);
    expect(r.ok && r.settings.pets[0].profile).toEqual(PROFILE);
    const cleared = r.ok ? applyPetsAction(r.settings, { type: 'update', id: 'p_000000', profile: null }, 1, rng) : null;
    expect(cleared?.ok && 'profile' in cleared.settings.pets[0]).toBe(false);
  });
});

describe('pet card: profile yes, photo only when asked', () => {
  const jpeg = (n: number) => {
    // SOI, then a SOF0 frame header (384x512) so the photo's size can be read from it, then padding and EOI
    const b = new Uint8Array(n);
    b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x00, 0x01, 0x80]);
    b[n - 2] = 0xff;
    b[n - 1] = 0xd9;
    return b;
  };

  it('carries name, species, colour, personality and memories, but not the photo by default', () => {
    const c = buildCard({ species: 'dog', color: { custom: { body: '#d6803a' } }, name: 'Rex', profile: PROFILE, photoJpeg: jpeg(4000) });
    expect(c.photo).toBeUndefined();
    const text = serializeCard(c);
    const r = parseCard(text, { kidMode: false });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.card.name).toBe('Rex');
    expect(r.card.species).toBe('dog');
    expect(r.card.color).toEqual({ custom: { body: '#d6803a' } });
    expect(r.card.profile).toEqual(PROFILE);
    expect(r.card.photo).toBeUndefined();
    expect(text).not.toContain('"photo"');
    expect(r.dropped).toEqual([]);
  });

  it('"Include the photo" adds it; a non-JPEG or oversized photo never travels', () => {
    const c = buildCard({ species: 'dog', color: null, name: 'Rex', profile: PROFILE, photoJpeg: jpeg(4000), includePhoto: true });
    expect(c.photo).toBe(bytesToBase64(jpeg(4000)));
    const r = parseCard(serializeCard(c), { kidMode: false });
    expect(r.ok && r.card.photo).toBe(c.photo);
    expect(buildCard({ species: 'dog', color: null, name: 'Rex', photoJpeg: new Uint8Array([1, 2, 3, 4, 5]), includePhoto: true }).photo).toBeUndefined();
    expect(buildCard({ species: 'dog', color: null, name: 'Rex', photoJpeg: jpeg(PHOTO_MAX_BYTES + 1), includePhoto: true }).photo).toBeUndefined();
    // a full card with portrait-sized data and the biggest photo still fits the card limit
    expect(Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + 160_000).toBeLessThan(CARD_MAX_BYTES);
    const bad = parseCard(JSON.stringify({ ...JSON.parse(serializeCard(c)), photo: bytesToBase64(new Uint8Array([1, 2, 3, 4, 5, 6])) }), { kidMode: false });
    expect(bad.ok && bad.dropped).toContain('photo');
  });

  it('an ordinary pet card is unchanged (no profile key), and an old Perch still reads a new card (version 1)', () => {
    const c = buildCard({ species: 'cat', color: null, name: 'Mochi' });
    expect(Object.keys(JSON.parse(serializeCard(c))).sort()).toEqual(['accessories', 'bio', 'color', 'kind', 'name', 'portrait', 'species', 'version']);
    expect(JSON.parse(serializeCard(buildCard({ species: 'dog', color: null, name: 'Rex', profile: PROFILE }))).version).toBe(1);
  });

  it('a card in kid-safe mode leaves out memories that are not kid-safe', () => {
    const p: PetProfile = { memorial: false, dials: null, memories: { ...MEM, toy: 'ghost costume' } };
    const r = parseCard(serializeCard(buildCard({ species: 'dog', color: null, name: 'Rex', profile: p })), { kidMode: true });
    expect(r.ok && r.card.profile?.memories.toy).toBe('');
    expect(r.ok && r.card.profile?.memories.food).toBe('roast chicken');
  });
});
