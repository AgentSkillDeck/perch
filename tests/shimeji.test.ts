import { describe, expect, it } from 'vitest';
import { validateManifest } from '../src/shared/pet-format';
import {
  blitPixels,
  cellOffset,
  parseShimejiActions,
  pickShimejiSet,
  planShimejiSheet,
  shimejiFrameNumber,
  shimejiManifest,
  shimejiPackId,
  shimejiPetName,
} from '../src/shared/shimeji';

const all = (n: number) => Array.from({ length: n }, (_, i) => `shime${i + 1}.png`);

describe('Shimeji frame mapping (standard numbering)', () => {
  it('maps a full 46-frame set to every Perch animation', () => {
    const plan = planShimejiSheet(all(46));
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const rows = Object.fromEntries(plan.rows.map((r) => [r.anim, r.images]));
    expect(rows).toEqual({
      idle: ['shime1.png'],
      walk: ['shime1.png', 'shime2.png', 'shime1.png', 'shime3.png'],
      run: ['shime1.png', 'shime2.png', 'shime1.png', 'shime3.png'],
      sit: ['shime11.png'],
      sleep: ['shime21.png'],
      drag: ['shime5.png', 'shime6.png', 'shime5.png', 'shime7.png'],
      fall: ['shime4.png'],
      happy: ['shime22.png', 'shime1.png'],
    });
    expect(plan.columns).toBe(4);
    expect(plan.rows.every((r) => r.from === 'standard')).toBe(true);
    // run is faster than walk
    expect(plan.rows.find((r) => r.anim === 'run')!.fps).toBeGreaterThan(plan.rows.find((r) => r.anim === 'walk')!.fps);
  });

  it('drops missing frames, leaves out empty animations, and needs shime1', () => {
    const plan = planShimejiSheet(['SHIME1.PNG', 'shime2.png', 'shime5.png']);
    if (!plan.ok) throw new Error(plan.error);
    const rows = Object.fromEntries(plan.rows.map((r) => [r.anim, r.images]));
    expect(rows.walk).toEqual(['shime1.png', 'shime2.png', 'shime1.png']);
    expect(rows.drag).toEqual(['shime5.png']); // falls to the shorter candidate
    expect(rows.sit).toBeUndefined();
    expect(rows.happy).toEqual(['shime1.png']);
    expect(planShimejiSheet(['shime2.png', 'shime3.png'])).toEqual({ ok: false, error: expect.stringMatching(/shime1\.png/) });
  });

  it('walk borrows idle when only shime1 exists', () => {
    const plan = planShimejiSheet(['shime1.png']);
    if (!plan.ok) throw new Error(plan.error);
    expect(plan.rows.map((r) => r.anim)).toEqual(['idle', 'walk', 'run', 'happy']);
  });

  it('produces a pet.json the pack validator accepts', () => {
    const plan = planShimejiSheet(all(46));
    if (!plan.ok) throw new Error(plan.error);
    const v = validateManifest(shimejiManifest({ id: shimejiPackId('Neko Girl'), name: shimejiPetName('Neko_Girl'), frameWidth: 128, frameHeight: 128, rows: plan.rows }));
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.manifest.id).toBe('shimeji-neko-girl');
    expect(v.manifest.name).toBe('Neko Girl');
    expect(v.manifest.animations!.drag).toEqual({ row: 5, frames: 4, fps: 6 });
  });
});

describe('actions.xml', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Mascot xmlns="http://www.group-finity.com/Mascot">
  <ActionList>
    <!-- <Action Name="Stand"><Animation><Pose Image="/shime9.png" /></Animation></Action> -->
    <Action Name="Stand" Type="Stay" BorderType="Floor">
      <Animation><Pose Image="/shime1.png" ImageAnchor="64,128" Velocity="0,0" Duration="250" /></Animation>
    </Action>
    <Action Name="Walk" Type="Move" BorderType="Floor">
      <Animation>
        <Pose Image="/shime1.png" ImageAnchor="64,128" Velocity="-2,0" Duration="5" />
        <Pose Image="/shime8.png" ImageAnchor="64,128" Velocity="-2,0" Duration="5" />
        <Pose Image="img\\Hero\\shime9.png" ImageAnchor="64,128" Velocity="-2,0" Duration="5" />
      </Animation>
    </Action>
    <Action Name="Pinched" Type="Embedded" Class="com.group_finity.mascot.action.Dragged">
      <Animation Condition="#{footX &lt; mascot.environment.cursor.x-50}"><Pose Image="/shime9.png" Duration="5" /></Animation>
      <Animation><Pose Image="/shime5.png" Duration="5" /><Pose Image="/shime10.png" Duration="5" /></Animation>
    </Action>
    <Action Name="Jumping" Type="Move"><Animation><Pose Image="/missing.png" Duration="2" /></Animation></Action>
  </ActionList>
</Mascot>`;

  it('reads poses from the default (last) Animation and turns durations into fps', () => {
    const a = parseShimejiActions(xml);
    expect(a.get('Stand')).toEqual({ images: ['shime1.png'], fps: 0.5 });
    expect(a.get('Walk')).toEqual({ images: ['shime1.png', 'shime8.png', 'shime9.png'], fps: 5 });
    expect(a.get('Pinched')!.images).toEqual(['shime5.png', 'shime10.png']);
  });

  it('actions.xml wins over the standard numbering, but only with frames that exist', () => {
    const plan = planShimejiSheet(all(46), parseShimejiActions(xml));
    if (!plan.ok) throw new Error(plan.error);
    const byAnim = Object.fromEntries(plan.rows.map((r) => [r.anim, r]));
    expect(byAnim.walk).toMatchObject({ images: ['shime1.png', 'shime8.png', 'shime9.png'], from: 'actions.xml' });
    expect(byAnim.drag).toMatchObject({ images: ['shime5.png', 'shime10.png'], from: 'actions.xml' });
    expect(byAnim.happy).toMatchObject({ from: 'standard' }); // Jumping names a file that is not in the set
    expect(byAnim.sit).toMatchObject({ images: ['shime11.png'], from: 'standard' });
  });

  it('never evaluates anything and survives junk', () => {
    expect(parseShimejiActions('<Action Name="Stand"><Animation><Pose Image="#{java.lang.System.exit(0)}" /></Animation></Action>').size).toBe(0);
    expect(parseShimejiActions('not xml at all').size).toBe(0);
    expect(parseShimejiActions(undefined as unknown as string).size).toBe(0);
  });
});

describe('finding the image set', () => {
  it('finds frames in a sub-folder and the shared conf/actions.xml above it', () => {
    const r = pickShimejiSet(['conf/actions.xml', 'conf/behaviors.xml', 'img/Hero/shime1.png', 'img/Hero/shime2.png', '__MACOSX/img/Hero/._shime1.png', 'readme.txt']);
    expect(r).toMatchObject({ ok: true, set: { dir: 'img/Hero', actionsXml: 'conf/actions.xml' } });
    if (r.ok) expect([...r.set.frames.keys()]).toEqual(['shime1.png', 'shime2.png']);
  });
  it("prefers the set's own conf", () => {
    const r = pickShimejiSet(['conf/actions.xml', 'img/Hero/conf/actions.xml', 'img/Hero/shime1.png']);
    expect(r).toMatchObject({ ok: true, set: { actionsXml: 'img/Hero/conf/actions.xml' } });
  });
  it('a flat folder works; several characters ask for one; none is an error', () => {
    expect(pickShimejiSet(['shime1.png', 'shime4.png'])).toMatchObject({ ok: true, set: { dir: '' } });
    expect(pickShimejiSet(['img/A/shime1.png', 'img/B/shime1.png'])).toEqual({ ok: false, error: expect.stringMatching(/more than one Shimeji/) });
    expect(pickShimejiSet(['pet.json', 'sheet.png'])).toEqual({ ok: false, error: expect.stringMatching(/shime1\.png/) });
  });
  it('frame names', () => {
    expect(shimejiFrameNumber('shime12.png')).toBe(12);
    expect(shimejiFrameNumber('Shime1.PNG')).toBe(1);
    expect(shimejiFrameNumber('shime.png')).toBeNull();
    expect(shimejiFrameNumber('shime1.png.exe')).toBeNull();
  });
  it('pack ids never collide with built-ins and are valid', () => {
    expect(shimejiPackId('cat')).toBe('shimeji-cat');
    expect(shimejiPackId('Hero.zip')).toBe('shimeji-hero');
    expect(shimejiPackId('💥')).toBe('shimeji-pet');
    expect(shimejiPackId('x'.repeat(200)).length).toBeLessThanOrEqual(64);
  });
});

describe('pixels', () => {
  // 2×1 source: red, green
  const src = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
  it('copies into a cell', () => {
    const dst = new Uint8Array(4 * 4 * 1);
    blitPixels(dst, 4, src, 2, 1, 1, 0, false);
    expect([...dst]).toEqual([0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0]);
  });
  it('mirrors left-right (Shimeji faces left, Perch faces right)', () => {
    const dst = new Uint8Array(4 * 2);
    blitPixels(dst, 2, src, 2, 1, 0, 0, true);
    expect([...dst]).toEqual([0, 255, 0, 255, 255, 0, 0, 255]);
  });
  it('smaller frames sit bottom-centre in the cell', () => {
    expect(cellOffset(128, 128, 64, 100)).toEqual({ x: 32, y: 28 });
    expect(cellOffset(128, 128, 128, 128)).toEqual({ x: 0, y: 0 });
  });
});
