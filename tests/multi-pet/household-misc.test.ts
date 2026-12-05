import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../helpers/rng.js';
import { defaultSettings, migrate, MAX_PETS_NOW, type Settings } from '../../src/shared/settings.js';
import { applyPetsAction, nextDefaultName, parsePetsAction } from '../../src/shared/household/pets-actions.js';
import { dislikeTrade, feedAll, onlookers } from '../../src/shared/household/feed-plan.js';
import { assignWatchers, shiftChange } from '../../src/shared/household/agent-roles.js';
import { pastEdge, planShyExit, planShyReturn } from '../../src/shared/household/shy-exit.js';
import { defaultPetName } from '../../src/shared/species/index.js';
import { DISPLAY, wpet } from './helpers.js';

const rng = () => mulberry32(7);
const base = (): Settings => migrate({ petId: 'cat' });

describe('pets:* actions (SPEC §1.4)', () => {
  it('add up to the cap, with the next free default name; at the cap it is rejected', () => {
    const r = applyPetsAction(base(), { type: 'add', species: 'dog' }, 100, rng(), defaultPetName);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings.pets).toHaveLength(2);
    expect(r.settings.pets[1]).toMatchObject({ species: 'dog', name: '', addedAt: 100 });
    expect(r.settings.petId).toBe('cat');
    // up to four pets at once; the fifth is rejected
    let full = r.settings;
    for (const sp of ['frog', 'duck']) {
      const n = applyPetsAction(full, { type: 'add', species: sp }, 200, rng());
      expect(n.ok).toBe(true);
      if (n.ok) full = n.settings;
    }
    expect(full.pets).toHaveLength(4);
    expect(applyPetsAction(full, { type: 'add', species: 'bunny' }, 300, rng())).toEqual({ ok: false, reason: 'cap' });
    expect(applyPetsAction(base(), { type: 'add', species: 'unicorn' }, 0, rng())).toEqual({ ok: false, reason: 'species' });
    expect(MAX_PETS_NOW).toBe(4);
  });

  it('a second cat gets a second name (Miso), not Mochi again', () => {
    const two = applyPetsAction(base(), { type: 'add', species: 'cat' }, 1, rng(), defaultPetName);
    expect(two.ok && two.settings.pets[1].name).toBe('Miso');
    expect(nextDefaultName('dog', [], 'Biscuit')).toBe('');
  });

  it('remove sends the pet home (Bring back keeps it); the last pet cannot be removed; restore brings it back', () => {
    const two = applyPetsAction(base(), { type: 'add', species: 'dog' }, 1, rng());
    if (!two.ok) throw new Error();
    const dogId = two.settings.pets[1].id;
    const r = applyPetsAction(two.settings, { type: 'remove', id: dogId }, 2, rng());
    expect(r.ok && r.settings.pets.map((p) => p.id)).toEqual([two.settings.pets[0].id]);
    expect(r.ok && r.settings.petsAway[0].id).toBe(dogId);
    if (!r.ok) return;
    expect(applyPetsAction(r.settings, { type: 'remove', id: r.settings.pets[0].id }, 3, rng())).toEqual({ ok: false, reason: 'last' });
    const back = applyPetsAction(r.settings, { type: 'restore', id: dogId }, 4, rng());
    expect(back.ok && back.settings.pets[1].id).toBe(dogId);
    expect(back.ok && back.settings.petsAway).toEqual([]);
  });

  it('removing the lead promotes the next pet and the legacy mirrors follow', () => {
    const two = applyPetsAction(base(), { type: 'add', species: 'dog' }, 1, rng());
    if (!two.ok) throw new Error();
    const r = applyPetsAction(two.settings, { type: 'remove', id: two.settings.pets[0].id }, 2, rng());
    expect(r.ok && r.settings.petId).toBe('dog');
  });

  it('swap: a new instance in the same slot and spot; the old one goes home; colour and name edits keep the instance', () => {
    const s = { ...base(), pets: [{ ...base().pets[0], position: { x: 500, y: 800, displayId: 1 }, size: 1.5 as const }] };
    const r = applyPetsAction(s, { type: 'swap', id: s.pets[0].id, species: 'penguin' }, 9, rng(), defaultPetName);
    if (!r.ok) throw new Error();
    expect(r.settings.pets[0]).toMatchObject({ species: 'penguin', position: { x: 500, y: 800, displayId: 1 }, size: 1.5 });
    expect(r.settings.pets[0].id).not.toBe(s.pets[0].id);
    expect(r.settings.petsAway[0].id).toBe(s.pets[0].id);
    expect(r.settings.petId).toBe('penguin');
    const u = applyPetsAction(r.settings, { type: 'update', id: r.settings.pets[0].id, name: 'Sir <Flaps>', color: 'not-a-colour-$$' }, 10, rng());
    expect(u).toEqual({ ok: false, reason: 'invalid' });
    const u2 = applyPetsAction(r.settings, { type: 'update', id: r.settings.pets[0].id, name: 'Sir <Flaps>', size: null }, 10, rng());
    expect(u2.ok && u2.settings.pets[0]).toMatchObject({ id: r.settings.pets[0].id, name: 'Sir Flaps', size: null });
  });

  it('reorder must be a permutation; parsePetsAction rejects junk', () => {
    const two = applyPetsAction(base(), { type: 'add', species: 'dog' }, 1, rng());
    if (!two.ok) throw new Error();
    const ids = two.settings.pets.map((p) => p.id);
    const r = applyPetsAction(two.settings, { type: 'reorder', ids: [ids[1], ids[0]] }, 2, rng());
    expect(r.ok && r.settings.petId).toBe('dog');
    expect(applyPetsAction(two.settings, { type: 'reorder', ids: [ids[0], ids[0]] }, 2, rng())).toEqual({ ok: false, reason: 'invalid' });
    expect(parsePetsAction('pets:add', { species: 'cat' })).toEqual({ type: 'add', species: 'cat' });
    expect(parsePetsAction('pets:add', { species: 3 })).toBeNull();
    expect(parsePetsAction('pets:nuke', {})).toBeNull();
    expect(parsePetsAction('pets:reorder', { ids: [1, 2] })).toBeNull();
    expect(defaultSettings().pets).toHaveLength(1);
  });
});

describe('feed plan (SPEC §3.6, tests 31–32)', () => {
  it('31. Feed all gives each awake pet its favourite, staggered 250 ms', () => {
    const drops = feedAll([wpet('a', 'cat', 300), wpet('b', 'dog', 500), wpet('c', 'frog', 700, { asleep: true })]);
    expect(drops.map((d) => [d.petId, d.food, d.delayMs])).toEqual([
      ['a', 'fish', 0],
      ['b', 'bone', 250],
    ]);
  });

  it('32. the dislike trade goes to a near pet that likes it, never to one that dislikes it, never across displays', () => {
    const cat = wpet('c', 'cat', 300);
    expect(dislikeTrade(cat, 'kibble', [cat, wpet('d', 'dog', 400)])).toBe('d'); // the showcase
    expect(dislikeTrade(cat, 'kibble', [cat, wpet('d', 'dog', 400, { displayId: 2 })])).toBeNull();
    expect(dislikeTrade(cat, 'kibble', [cat, wpet('d', 'dog', 1400)])).toBeNull(); // too far
    const duck = wpet('k', 'duck', 300);
    expect(dislikeTrade(duck, 'lemon', [duck, wpet('h', 'hamster', 350)])).toBeNull(); // the hamster dislikes lemon too
    expect(dislikeTrade(duck, 'lemon', [duck, wpet('s', 'slime', 360)])).toBe('s');
    expect(dislikeTrade(cat, 'fish', [cat, wpet('p', 'penguin', 360)])).toBeNull(); // the cat likes fish: no trade
    expect(onlookers(cat, 'fish', [cat, wpet('p', 'penguin', 360), wpet('d', 'dog', 380)])).toEqual(['p']);
  });
});

describe('agent roles (SPEC §3.7, tests 33–34)', () => {
  it('33. the most curious awake pet watches the first session; extra sessions go to the last watcher', () => {
    const a = wpet('a', 'dog', 300, { needs: { tiredness: 0.1, boredom: 0.5, affection: 0.5, curiosity: 0.9 } });
    const b = wpet('b', 'frog', 500, { needs: { tiredness: 0.6, boredom: 0.5, affection: 0.5, curiosity: 0.2 } });
    expect(assignWatchers([a, b], [{ id: 's2', startedAt: 20 }, { id: 's1', startedAt: 10 }])).toEqual({ s1: 'a', s2: 'b' });
    expect(assignWatchers([a, b], [{ id: 's1', startedAt: 1 }, { id: 's2', startedAt: 2 }, { id: 's3', startedAt: 3 }]).s3).toBe('b');
    expect(assignWatchers([{ ...a, asleep: true }, b], [{ id: 's1', startedAt: 1 }])).toEqual({ s1: 'b' });
    expect(assignWatchers([{ ...a, asleep: true }], [{ id: 's1', startedAt: 1 }])).toEqual({});
  });

  it('34. the shift change hands the watch to an awake, available pet on the same display, never a sleeper', () => {
    const a = wpet('a', 'dog', 300);
    expect(shiftChange('a', [a, wpet('b', 'cat', 500)], new Set(['a']))).toBe('b');
    expect(shiftChange('a', [a, wpet('b', 'cat', 500, { asleep: true })], new Set(['a']))).toBeNull();
    expect(shiftChange('a', [a, wpet('b', 'cat', 500, { displayId: 2 })], new Set(['a']))).toBeNull();
  });
});

describe('shy together (SPEC §3.8, A.2, tests 35–37)', () => {
  const floors = { 1: { ...DISPLAY }, 2: { left: 1470, right: 3390, y: 1000 } };
  it('35/36. every pet exits through an edge of its own display; hidden only once past the edge', () => {
    const pets = [wpet('a', 'cat', 200), wpet('b', 'dog', 600), wpet('c', 'frog', 3000, { displayId: 2 })];
    const plan = planShyExit(pets, floors);
    expect(plan.map((p) => p.petId).sort()).toEqual(['a', 'b', 'c']);
    const a = plan.find((p) => p.petId === 'a')!;
    const b = plan.find((p) => p.petId === 'b')!;
    const c = plan.find((p) => p.petId === 'c')!;
    expect(a).toMatchObject({ edge: 'left', leader: true, delayMs: 0 });
    expect(b).toMatchObject({ edge: 'left', leader: false, delayMs: 120 });
    expect(c).toMatchObject({ edge: 'right', leader: true });
    expect(c.exitX).toBeGreaterThan(3390);
    expect(pastEdge({ x: 10, width: 64 }, a, floors[1])).toBe(false);
    expect(pastEdge({ x: a.exitX, width: 64 }, a, floors[1])).toBe(true);
  });

  it('37. the return order is reversed, the leader peeks first, 400 ms apart', () => {
    const plan = planShyExit([wpet('a', 'cat', 200), wpet('b', 'dog', 600)], floors);
    expect(planShyReturn(plan)).toEqual([
      { petId: 'a', delayMs: 0, peekFirst: true },
      { petId: 'b', delayMs: 400, peekFirst: false },
    ]);
  });
});
