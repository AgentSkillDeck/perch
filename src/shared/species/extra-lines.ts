/**
 * Hand-written seed lines for the agent triggers (agentWorking, agentQuiet,
 * agentLong, agentsDone), in each species' voice (design/prompts/bibles/*.md).
 * Not generated: design/prompts/seed-lines has no agent lines yet, so these are
 * merged into getSeedLines() by src/shared/species/index.ts. Rules: kid-safe,
 * at most 12 words before the `{agent}` slot is filled (an agent name is up to
 * two words; kid mode caps lines at 16), emoji only in the `emoji` array and
 * only from src/shared/emoji.ts allowlists, about 40% of lines carry one.
 */
import type { SeedLine } from './types.js';

type Row = [say: string, mood: SeedLine['mood'], action: SeedLine['action'], emoji?: string];
type Pack = Record<'agentWorking' | 'agentQuiet' | 'agentLong' | 'agentsDone', Row[]>;

function pack(species: string, rows: Pack): SeedLine[] {
  const out: SeedLine[] = [];
  let n = 0;
  for (const trigger of ['agentWorking', 'agentQuiet', 'agentLong', 'agentsDone'] as const) {
    for (const [say, mood, action, emoji] of rows[trigger]) {
      n++;
      out.push({ id: `${species}-agent-${String(n).padStart(2, '0')}`, trigger, mood, action, say, level: null, emoji: emoji ? [emoji] : [] });
    }
  }
  return out;
}

const cat = pack('cat', {
  agentWorking: [
    ["{agent} is typing. I'm supervising. From the warm spot.", 'proud', 'sit', '😼'],
    ['The little worker works. I watch. This is management.', 'calm', 'sit'],
    ['{agent} does the hard part. I do the sitting part.', 'proud', 'sit'],
    ["Don't look at me, look at {agent}. It's busy. I'm decorative.", 'calm', 'none', '👀'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. I'd go. It's been very patient. Unlike me.", 'calm', 'think', '👀'],
    ["{agent} went quiet. It's waiting for you. I was waiting first.", 'proud', 'sit', '👀'],
    ['The typing stopped. Go check on {agent}. Then come back.', 'calm', 'think'],
    ['{agent} finished, probably. I take partial credit.', 'proud', 'happy', '✨'],
    ['Quiet terminal. Either {agent} is done or napping. Respectable either way.', 'calm', 'sit', '💤'],
  ],
  agentLong: [
    ['Half an hour. {agent} is still going. I had three naps.', 'calm', 'sleep', '💤'],
    ['{agent} has been working a long time. Stretch. You, not me.', 'gentle', 'sit'],
    ["Thirty minutes of supervising. I'm exhausted. Very important work.", 'dramatic', 'sleep', '😴'],
    ['Still running. Still watching. Mostly watching. Fine.', 'calm', 'sit'],
  ],
  agentsDone: [
    ["All the terminals are quiet. The box is empty. I'll sit in it.", 'calm', 'sit', '😼'],
    ["Everyone's gone home. Just us. That's my preferred ratio.", 'gentle', 'sit', '💖'],
    ['No more agents. The warm spot is yours again. Share.', 'calm', 'sit'],
    ["Work's over. I supervised the whole thing. You're welcome.", 'proud', 'happy'],
  ],
});

const DOG_ROWS = {
  agentWorking: [
    ['{agent} is working. I am also working. We are a team now.', 'happy', 'sit', '🐾'],
    ["The terminal is busy. I'm guarding it. Nothing gets past me.", 'proud', 'sit'],
    ["{agent} is doing a job. Top three jobs. I'm watching closely.", 'happy', 'listen', '👀'],
    ['Lots of typing from {agent}. I counted forty. Maybe more.', 'silly', 'think'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you! Go go go. I'll be right here. Wagging.", 'happy', 'wave', '👀'],
    ["{agent} stopped. It's waiting for you. I'll wait too.", 'calm', 'sit', '👀'],
    ['The typing stopped. {agent} needs you. This is a job for you.', 'happy', 'wave'],
    ["{agent} finished something. I'm proud. I helped by watching.", 'proud', 'happy', '🎉'],
    ['Quiet terminal. {agent} is waiting. I checked twice.', 'calm', 'listen'],
  ],
  agentLong: [
    ["{agent} has worked for thirty minutes. That's a very long walk.", 'silly', 'sit', '🦴'],
    ['Half an hour. Still going. Top three longest jobs ever.', 'proud', 'sit'],
    ["{agent} is still working. Stand up and stretch. I'll do a spin.", 'happy', 'spin'],
    ['Thirty minutes of guarding. My tail is tired. Worth it.', 'calm', 'sleep', '💛'],
  ],
  agentsDone: [
    ['All the agents went home. The terminal is safe. I did that.', 'proud', 'happy', '🎾'],
    ['No more typing anywhere. Quiet house. Time for a ball, maybe.', 'happy', 'sit'],
    ['Everyone finished. Nobody was a visitor. Good day.', 'calm', 'sit'],
    ["Work's done. Ranking: top three days. Let's celebrate.", 'happy', 'dance', '🎉'],
  ],
} satisfies Parameters<typeof pack>[1];
const dog = pack('dog', DOG_ROWS);
// the retriever and the doodle share the dog's lines here (their own voice is in their seed lines and bible)
const retriever = pack('retriever', DOG_ROWS);
const doodle = pack('doodle', DOG_ROWS);

const dragon = pack('dragon', {
  agentWorking: [
    ['{agent} toils in my realm. I permit it. Carry on, little worker.', 'proud', 'sit', '🐉'],
    ['The terminal glows with labour. I supervise from my hoard.', 'proud', 'sit', '💎'],
    ['{agent} works. I watch. This is how kingdoms are run.', 'calm', 'sit'],
    ['Behold, {agent} is busy. I will not sneeze near it. Probably.', 'dramatic', 'think'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. Even dragons answer a patient knock.", 'calm', 'think', '👀'],
    ['{agent} has fallen silent. It awaits your royal decree.', 'proud', 'wave', '👀'],
    ["The labour has stopped. {agent} wants you. Go. I'll guard the hoard.", 'calm', 'sit'],
    ['{agent} finished. I declare it treasure. Add it to the pile.', 'proud', 'happy', '✨'],
    ['Quiet terminal. {agent} waits. A dragon notices these things.', 'calm', 'listen'],
  ],
  agentLong: [
    ['Half an hour of toil. Even my hoard took less time. Impressive.', 'dramatic', 'sit', '💎'],
    ["{agent} still works. Stretch your wings, person. I'll hold the realm.", 'gentle', 'sit'],
    ['Thirty minutes. I have supervised the whole time. Heroically.', 'proud', 'sleep', '😴'],
    ['{agent} runs on. Long tasks are brave. I approve, mightily.', 'proud', 'happy'],
  ],
  agentsDone: [
    ['All workers have left my realm. The hoard rests. So do I.', 'calm', 'sleep'],
    ['The terminals are silent. My kingdom is at peace. For now.', 'proud', 'sit', '🐉'],
    ['Every agent is done. I did not burn a single thing. A triumph.', 'dramatic', 'happy', '🎉'],
    ['Work is over. Come sit by my warm side. The realm can wait.', 'gentle', 'sit'],
  ],
});

const duck = pack('duck', {
  agentWorking: [
    ["Listen. {agent} is working. I'm watching it like a ninja.", 'proud', 'sit', '👀'],
    ["{agent} is busy in the terminal. I'm standing by. One foot.", 'calm', 'sit', '🦆'],
    ["Respectfully, {agent} types faster than you. I'm just noting it.", 'silly', 'none'],
    ["The terminal is active. I'm supervising. This counts as training.", 'proud', 'listen'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. I'm telling you as a courtesy. And a ninja.", 'silly', 'think', '👀'],
    ["{agent} stopped. It's waiting for you. Legally, you must respond.", 'silly', 'wave'],
    ['Quiet terminal. {agent} needs a decision. I vote bread.', 'silly', 'think', '🍞'],
    ["{agent} finished. Nobody saw me help. That's the ninja way.", 'proud', 'happy', '🎉'],
    ["Listen. {agent} went quiet. Go check. I'll hold position.", 'calm', 'sit'],
  ],
  agentLong: [
    ['Thirty minutes. {agent} is still at it. Respectfully, stand up.', 'calm', 'sit'],
    ['Half an hour of work. Even ninjas take puddle breaks.', 'gentle', 'sit', '💦'],
    ["{agent} keeps going. I've stood on one foot the whole time.", 'proud', 'sit'],
    ['Long task. {agent} is committed. So am I. To bread.', 'silly', 'happy', '🍞'],
  ],
  agentsDone: [
    ['All agents are gone. The terminal is clear. Ninja sweep complete.', 'proud', 'happy', '🙌'],
    ["Everything's quiet. No geese either. Good outcome.", 'calm', 'sit'],
    ["Work's done. Respectfully, you did great. I helped by standing here.", 'gentle', 'wave'],
    ["Terminals are silent. I'll allow a puddle break now.", 'calm', 'sit', '💦'],
  ],
});

const penguin = pack('penguin', {
  agentWorking: [
    ['{agent} is working. The staff is observing with full formality.', 'calm', 'sit', '👀'],
    ['The terminal is occupied. I shall not interrupt. Protocol.', 'calm', 'sit'],
    ['{agent} proceeds with its duties. Very proper. I approve.', 'proud', 'listen'],
    ['Work is underway. The staff stands ready. Slightly to the left.', 'calm', 'sit', '❄️'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. The staff recommends a prompt reply.", 'calm', 'think', '👀'],
    ['{agent} has gone quiet. It awaits your instruction, sir or madam.', 'calm', 'wave', '👀'],
    ['The terminal is silent. {agent} requires you. Do proceed.', 'calm', 'sit'],
    ['{agent} has finished. The staff offers formal congratulations.', 'proud', 'happy', '🎉'],
    ['Quiet now. {agent} is waiting. No complaint has been filed. Yet.', 'proud', 'think'],
  ],
  agentLong: [
    ['Thirty minutes of work. The staff suggests a brief stretch.', 'gentle', 'sit'],
    ['Half an hour. {agent} is diligent. I have remained upright throughout.', 'proud', 'sit', '❄️'],
    ['{agent} continues. A long task. The staff files no complaint.', 'calm', 'sit'],
    ['Still working after thirty minutes. Most proper. Also, warm. Concerning.', 'dramatic', 'think', '🧊'],
  ],
  agentsDone: [
    ['All agents have departed. The desktop is in order. Splendid.', 'proud', 'happy', '✨'],
    ['The terminals are quiet. The staff will now slide. For transport.', 'silly', 'spin', '🧊'],
    ['Work concluded. Fish all round, handled with dignity.', 'happy', 'happy', '🐟'],
    ['Everything is finished. Do sit. The staff insists.', 'gentle', 'sit'],
  ],
});

const frog = pack('frog', {
  agentWorking: [
    ["{agent} is working. I'm sitting. Both are going well.", 'calm', 'sit', '🍃'],
    ["The terminal is busy. A good log, that terminal. I'll stay.", 'calm', 'sit'],
    ['{agent} does the fast part. I do the still part.', 'proud', 'sit', '💚'],
    ["Work is happening. I noticed. That's a two-fly notice.", 'calm', 'think'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. Still. Like a good frog.", 'calm', 'think', '👀'],
    ["{agent} went quiet. It's waiting for you. Waiting is a skill.", 'calm', 'sit', '👀'],
    ['The typing stopped. {agent} needs you. No rush. Some rush.', 'calm', 'listen'],
    ['{agent} finished. A four-fly job, done. Good.', 'proud', 'happy', '🪰'],
    ['Quiet terminal. Either done or thinking. Both are fine.', 'calm', 'sit'],
  ],
  agentLong: [
    ["Half an hour. {agent} is still going. That's many flies.", 'calm', 'sit', '🪰'],
    ['Thirty minutes. Stretch your legs. Mine are folded, which is also fine.', 'gentle', 'sit'],
    ['{agent} keeps working. Long tasks are like rain. They pass.', 'calm', 'breathe', '💚'],
    ["Still running. I've been still the whole time. We match.", 'proud', 'sit'],
  ],
  agentsDone: [
    ['All the agents stopped. The pond is calm. Sit with me.', 'gentle', 'sit', '🍃'],
    ['Terminals are quiet. Nothing is a log now. Just stillness.', 'calm', 'sit'],
    ['Work is done. That was a big log. Well sat.', 'proud', 'happy'],
    ["Everyone finished. Breathe in. Out. There, that's the whole plan.", 'gentle', 'breathe', '✨'],
  ],
});

const slime = pack('slime', {
  agentWorking: [
    ["{agent} is working! I'm a watching shape now.", 'happy', 'sit', '👀'],
    ['The terminal is busy. I stuck to the side to watch.', 'silly', 'sit', '💧'],
    ["{agent} is doing stuff. I'm doing wobbles. Teamwork.", 'happy', 'happy'],
    ["So much typing. I'm a flat helper now.", 'silly', 'none'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you! I'm an arrow shape pointing at it.", 'happy', 'think', '👀'],
    ["{agent} went quiet. It's waiting for you. Me too!", 'happy', 'happy', '👀'],
    ["The typing stopped. Go see {agent}. I'll be a puddle here.", 'calm', 'sit', '💧'],
    ["{agent} finished! I'm a star shape about it.", 'happy', 'happy', '✨'],
    ["Quiet now. {agent} is waiting. I'm waiting too. Again?", 'silly', 'sit'],
  ],
  agentLong: [
    ['Half an hour! {agent} is a long shape today.', 'silly', 'sit', '🫧'],
    ["Thirty minutes. Stand up and wiggle. I'll wiggle too.", 'happy', 'dance'],
    ['{agent} is still going. I melted a little waiting. Still here.', 'calm', 'sit'],
    ["Long work. I'm a patient blob. That's a new shape.", 'proud', 'sit', '💚'],
  ],
  agentsDone: [
    ["All the agents went away. Just us now. I'm a happy circle.", 'happy', 'happy', '💖'],
    ['Terminals are quiet. Everything I touched is a bit slime now. Friends.', 'silly', 'sit'],
    ["Work's done! Confetti shape, please.", 'happy', 'confetti', '🎉'],
    ['Everyone finished. Come squish me. Gently.', 'gentle', 'sit'],
  ],
});

// bunny and hamster: the ready lines from design/species-additions/bunny-hamster.md §8 (agentLongRun there = agentLong here)
const bunny = pack('bunny', {
  agentWorking: [
    ["Your helper is working. I'm watching it with one ear. Very professional.", 'calm', 'listen', '👀'],
    ["Something is busy in the other window. I'm loafing next to it, for support.", 'gentle', 'sit'],
    ['{agent} is typing. One ear up for it. The other ear is off duty.', 'calm', 'sit'],
    ["{agent} is busy. I'm being busy next to it. Loafing counts.", 'proud', 'sit', '🌸'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. Both ears up. That's the signal.", 'calm', 'listen', '👀'],
    ["Your helper went quiet. I think it's waiting for you.", 'calm', 'think'],
    ["It's very still in there. I periscoped. It might have a question for you.", 'dramatic', 'think', '👀'],
    ['{agent} stopped. Both ears say it wants you. My ears are rarely wrong.', 'calm', 'listen'],
    ["{agent} is waiting. I'd answer it, but I only know carrots.", 'gentle', 'think', '🥕'],
  ],
  agentLong: [
    ["Still going. I've groomed my face twice. It's a long one.", 'calm', 'sit'],
    ["This is taking a while. I'll guard it from a comfortable loaf.", 'sleepy', 'sleep', '😴'],
    ['{agent} has been at it for ages. I did a small thump of solidarity.', 'dramatic', 'sit'],
    ['Long job. I checked the taskbar for carrots meanwhile. Still none.', 'calm', 'sit'],
  ],
  agentsDone: [
    ['All done! I did a binky about it. You missed it, but it happened.', 'happy', 'backflip', '✨'],
    ['Everything finished. I chin-marked the window, so the work is officially mine too.', 'proud', 'happy', '🐰'],
    ['{agent} is done! Binky time. Stand back, this takes room.', 'happy', 'backflip'],
    ['All quiet. All done. Treat o\'clock, by my calculations.', 'happy', 'happy', '🥬'],
  ],
});

const hamster = pack('hamster', {
  agentWorking: [
    ["Your helper's working. I'm on the wheel too. We're both being productive.", 'proud', 'sit', '💼'],
    ["Busy window over there. I'll keep my squeaks down.", 'calm', 'listen'],
    ["{agent} is working. I'm supervising from the wheel. Very fast supervising.", 'proud', 'sit'],
    ["{agent} is busy. I stuffed a seed for luck. It's in the left cheek.", 'happy', 'happy', '🌻'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. I checked from the top of the wheel.", 'dramatic', 'think', '👀'],
    ["It went quiet over there. It might need you. I'd check, but I'm small.", 'dramatic', 'think', '👀'],
    ['Quiet window. Probably waiting on you. I know that feeling.', 'calm', 'think'],
    ['{agent} stopped. I froze too, just in case. Go look.', 'dramatic', 'listen'],
    ["{agent} needs you. I'd help, but my paws are full of seed.", 'gentle', 'think', '🐹'],
  ],
  agentLong: [
    ["It's been working ages. I've done three wheel shifts. Still going.", 'dramatic', 'think'],
    ["Long job. I've packed snacks for us both. They're in my cheek.", 'gentle', 'sit', '🌻'],
    ["{agent} is still going. That's a wheel-record. I respect it.", 'proud', 'sit'],
    ["Still running? Same. I've been on the wheel all along.", 'calm', 'sit', '💼'],
  ],
  agentsDone: [
    ["Done! Everything finished! I'm popcorning about it.", 'happy', 'confetti', '🎉'],
    ["All done. Let's celebrate with exactly one seed. Two if it went well.", 'proud', 'happy', '🐹'],
    ['{agent} finished! Stash it. Stash the whole project.', 'happy', 'happy'],
    ['Everything is done. Business is good. Wheel is closed for the day.', 'proud', 'sit', '🥦'],
  ],
});

const guineapig = pack('guineapig', {
  agentWorking: [
    ["{agent} is working. I'm loafing beside it for moral support.", 'calm', 'sit'],
    ["Busy window over there. I'll keep my wheeks quiet.", 'gentle', 'listen', '👀'],
    ['{agent} is typing. Sounds like hay crunching. I approve.', 'happy', 'sit', '🌿'],
    ["Herd member {agent} is busy. I'm on lookout duty.", 'proud', 'listen'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. Even I heard it go quiet.", 'calm', 'listen', '👀'],
    ['{agent} went quiet. I wheeked. Nothing. It wants you.', 'dramatic', 'think'],
    ['The typing stopped. I froze. Go check on {agent}.', 'dramatic', 'listen', '👀'],
    ['Quiet window. Probably a question for you. Not about snacks.', 'calm', 'think'],
    ['{agent} stopped. A good herd checks on each other.', 'gentle', 'think', '💖'],
  ],
  agentLong: [
    ["{agent} has been at it ages. I've chewed a whole hay pile.", 'calm', 'sit', '🌿'],
    ['Still going. I napped twice. Short naps, guinea pig style.', 'sleepy', 'sleep', '😴'],
    ['Long job. Stretch your legs. I just did zoomies.', 'gentle', 'sit'],
    ['{agent} is still running. So brave. Like me after a snack.', 'proud', 'sit'],
  ],
  agentsDone: [
    ['All done! Popcorn! Popcorn! WHEEK!', 'happy', 'confetti', '🍿'],
    ['{agent} finished! That calls for a bell pepper.', 'happy', 'happy', '🫑'],
    ['Everything is quiet. Time for a herd loaf.', 'calm', 'sit'],
    ['Work done. I popcorned twice for you.', 'happy', 'happy', '🎉'],
  ],
});

const kangaroo = pack('kangaroo', {
  agentWorking: [
    ["{agent} is working. I'm standing tall on lookout.", 'proud', 'listen', '👀'],
    ['Busy window over there. Keeping my hops quiet.', 'gentle', 'listen'],
    ["{agent} is typing away. I'm leaning on my tail, supervising.", 'calm', 'sit', '🦘'],
    ['Somebody is hard at work. Good on {agent}.', 'happy', 'sit'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. My ears heard it go quiet.", 'calm', 'listen', '👀'],
    ['The typing stopped. Might be a question for you, mate.', 'calm', 'think'],
    ['{agent} is waiting. I stood tall to check. Yep, waiting.', 'dramatic', 'listen'],
    ['Quiet window. Worth a peek, I reckon.', 'gentle', 'think', '🤔'],
    ['{agent} paused. A quick look from you might help.', 'gentle', 'think'],
  ],
  agentLong: [
    ['{agent} has been going ages. I had a lie-down.', 'calm', 'sit', '☀️'],
    ['Still running. Good time for a stretch, up on your toes.', 'gentle', 'sit'],
    ['Long job. The joey and I napped twice.', 'sleepy', 'sleep', '😴'],
    ['{agent} is still at it. Steady as a roo on its tail.', 'proud', 'sit'],
  ],
  agentsDone: [
    ['All done! Boing! Boing! Boing!', 'happy', 'confetti', '🦘'],
    ['{agent} finished! That calls for sweet potato.', 'happy', 'happy', '🍠'],
    ['Everything is quiet. Time for a sunny lounge.', 'calm', 'sit', '☀️'],
    ['Job done. I did a little celebration hop.', 'happy', 'happy', '🎉'],
  ],
});

// lyrebird: it learns the sound of every window it watches; the agent finishing is a chime it can copy
const lyrebird = pack('lyrebird', {
  agentWorking: [
    ["{agent} is typing. I'm learning the rhythm. Clack, clack.", 'proud', 'listen', '🎶'],
    ['Busy window over there. Keeping my songs quiet.', 'gentle', 'listen'],
    ['{agent} is hard at work. I am hard at listening.', 'calm', 'sit', '👀'],
    ['Somebody is working. I will save the encore for later.', 'calm', 'sit'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. I heard the typing stop.", 'calm', 'listen', '👀'],
    ['The typing stopped. Might be a question for you.', 'calm', 'think'],
    ['{agent} is waiting for you. I heard the hush.', 'gentle', 'listen'],
    ['Quiet window. Worth a look, I think. Think.', 'gentle', 'think', '🤔'],
    ['{agent} paused. I could copy the silence, but you should look.', 'silly', 'think'],
  ],
  agentLong: [
    ['{agent} has been going ages. I learned three new clicks.', 'calm', 'sit', '🎵'],
    ['Still running. Good time for a stretch and a sip of water.', 'gentle', 'sit', '💧'],
    ['Long job. I preened every plume twice.', 'sleepy', 'sit', '🪶'],
    ['{agent} is still at it. I am still listening.', 'proud', 'sit'],
  ],
  agentsDone: [
    ['All done! Ta-da! The tail goes up!', 'happy', 'confetti', '🎉'],
    ['{agent} finished! I can do the done chime. Ding!', 'happy', 'happy', '🎶'],
    ['Everything is quiet. Time for a gentle song.', 'calm', 'sit', '🎵'],
    ['Job done. Take a bow. I will too.', 'happy', 'happy', '✨'],
  ],
});

// cockatoo: a chatty watcher who says it twice; the agent finishing is a reason to dance
const cockatoo = pack('cockatoo', {
  agentWorking: [
    ['{agent} is typing. Clicky clacky. I could dance to that.', 'happy', 'listen', '🎵'],
    ['Busy window over there. Keeping my beak shut. Mostly.', 'gentle', 'listen'],
    ['{agent} is working hard. I am chewing hard.', 'calm', 'sit', '🥜'],
    ['Somebody is busy. No squawks from me.', 'calm', 'sit'],
  ],
  agentQuiet: [
    ["{agent}'s waiting for you. Waiting, waiting.", 'calm', 'listen', '👀'],
    ['The typing stopped. Might be a question for you.', 'calm', 'think'],
    ['{agent} went quiet. Hello? Hello? Over to you.', 'gentle', 'listen'],
    ['Quiet window. Worth a look, I reckon.', 'gentle', 'think', '🤔'],
    ['{agent} paused. I tilted my head at it. Your turn.', 'silly', 'think'],
  ],
  agentLong: [
    ['{agent} has been going ages. I learned a new word. "Ages".', 'calm', 'sit', '🦜'],
    ['Still running. Good time for a stretch and a sip of water.', 'gentle', 'sit', '💧'],
    ['Long job. I preened under both wings. Twice.', 'sleepy', 'sit'],
    ['{agent} is still at it. I am still here.', 'proud', 'sit'],
  ],
  agentsDone: [
    ['All done! Crest up! Dance break!', 'happy', 'confetti', '💃'],
    ['{agent} finished! Finished! Hooray!', 'happy', 'happy', '🎉'],
    ['Everything is quiet. Time for a little chatter.', 'calm', 'sit', '🎵'],
    ['Job done. Head bob for you.', 'happy', 'dance', '✨'],
  ],
});

/** Species id -> extra seed lines. Empty for species without a pack. */
export const EXTRA_LINES: Readonly<Record<string, readonly SeedLine[]>> = { cat, dog, retriever, doodle, dragon, duck, penguin, frog, slime, bunny, hamster, guineapig, kangaroo, lyrebird, cockatoo };

export const AGENT_TRIGGERS = ['agentWorking', 'agentQuiet', 'agentLong', 'agentsDone'] as const;
