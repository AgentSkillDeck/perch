/**
 * Smoke test: npx tsx src/main/brain/smoke.ts [provider]
 * Detects providers, prints statuses, asks the chosen (or auto) provider with a 'tap' event.
 */
import { Brain } from './index.js';
import type { BrainContext } from '../../shared/brain-types.js';

async function main(): Promise<void> {
  const choice = process.argv[2] ?? 'auto';
  const brain = new Brain({
    getSettings: () => ({ smartReplies: true, brainProvider: choice, brainModels: {}, brainMaxPerHour: 60 }),
    fake: process.env.PERCH_FAKE_BRAIN === '1',
  });

  const t0 = Date.now();
  const statuses = await brain.rescan();
  console.log(`providers (scanned in ${Date.now() - t0} ms):`);
  for (const s of statuses) {
    console.log(`  ${s.available ? '+' : '-'} ${s.id.padEnd(7)} ${s.detail}${s.models?.length ? ` models=${s.models.slice(0, 5).join(',')}` : ''}`);
  }

  const picked = brain.pickProvider();
  console.log(`picked: ${picked ? picked.id : 'none'} (setting=${choice})`);
  if (!picked) {
    process.exitCode = 1;
    return;
  }

  const ctx: BrainContext = {
    petName: 'Mochi',
    species: 'cat',
    personality: 'playful, a bit dramatic, secretly very caring',
    allowedActions: ['backflip', 'hearts', 'confetti', 'dance', 'wave', 'spin', 'sleep', 'breathe', 'none'],
    allowedSounds: ['purr', 'meow', 'chirp'],
    event: 'tap',
    timeOfDay: 'afternoon',
    history: [],
  };
  const t1 = Date.now();
  const reply = await brain.ask(ctx);
  console.log(`ask took ${Date.now() - t1} ms`);
  console.log(JSON.stringify(reply, null, 2));
  if (!reply) process.exitCode = 2;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
