/**
 * Smoke test: npx tsx src/main/brain/smoke.ts [provider] [message]
 * Runs the full live pipeline for the cat (renderSystemPrompt with the bible + renderUserPrompt +
 * strict replySchema) against one provider, printing the args used (minus prompt bodies), the
 * latency and the validated reply. PERCH_FAKE_BRAIN=1 spawns nothing.
 */
import { Brain } from './index.js';
import { requireSpecies } from '../../shared/species/index.js';
import { renderSystemPrompt, renderUserPromptWithMeta } from '../../shared/brain-prompt.js';
import { replySchema, schemaForCli } from '../../shared/brain-schema.js';

function redactArgs(args: string[]): string[] {
  return args.map((a) => (a.length > 120 ? `<${a.length} chars>` : a));
}

async function main(): Promise<void> {
  const choice = process.argv[2] ?? 'auto';
  const message = process.argv[3] ?? 'finally fixed the bug!!';
  const brain = new Brain({
    getSettings: () => ({ smartReplies: true, brainProvider: choice, brainModels: {}, brainMaxPerHour: 60, kidMode: false, petNames: {} }),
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
  if (!picked && process.env.PERCH_FAKE_BRAIN !== '1') {
    process.exitCode = 1;
    return;
  }

  const cat = requireSpecies('cat');
  const system = renderSystemPrompt(cat, { kidMode: false });
  const user = renderUserPromptWithMeta({
    species: cat,
    kidMode: false,
    now: new Date(),
    bodyMood: 'content',
    tapCount: 14,
    sessionMin: 212,
    event: 'message',
    recentLines: ['That was my good ear. Anyway.', "I have claimed this window. It was empty. Now it's mine."],
    history: [],
    userText: message,
  });
  const schema = schemaForCli(replySchema(cat));
  console.log(`system prompt: ${system.length} chars; user prompt: ${user.text.length} chars; angle="${user.angle}"; length="${user.length}"`);
  if (picked?.buildArgs) {
    const built = picked.buildArgs({ system, user: user.text }, undefined, schema);
    console.log(`args (${built.cmd}):`, JSON.stringify(redactArgs(built.args)));
  }

  const t1 = Date.now();
  const reply = await brain.askLive({ species: 'cat', text: message, event: 'message', bodyMood: 'content', tapCount: 14, sessionMin: 212, recentLines: ['That was my good ear. Anyway.'] });
  console.log(`askLive took ${Date.now() - t1} ms`);
  console.log(JSON.stringify(reply, null, 2));
  console.log(`status: ${JSON.stringify(brain.status())}`);
  if (!reply || reply.fallback) process.exitCode = 2;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
