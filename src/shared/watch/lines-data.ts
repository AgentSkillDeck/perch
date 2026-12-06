/**
 * Watch seed lines. design/watch/seed-lines.json is generated from this array
 * (tests/watch/lines.test.ts keeps them in sync). Kid-safe by construction;
 * `cameraOnKid` is the kinder camera variant used when kidMode is on.
 */
import type { WatchLine } from './types.js';

const L = (id: string, trigger: WatchLine['trigger'], species: string, say: string, action?: string, emoji?: string[]): WatchLine => {
  const l: WatchLine = { id, trigger, species, say };
  if (action) l.action = action;
  if (emoji && emoji.length) l.emoji = emoji;
  return l;
};

export const WATCH_LINES: WatchLine[] = [
  // mic on
  L('w-mic-01', 'micOn', 'any', '🎤 {app} is using your mic', 'listen'),
  L('w-mic-02', 'micOn', 'any', "{app} is listening. I'm not. 🎤", 'listen'),
  L('w-mic-03', 'micOn', 'any', "mic's live. {app} has it. 🎤", 'listen'),
  L('w-mic-cat', 'micOn', 'cat', "🎤 {app} has your mic. I'll cover my ears. politely.", 'listen'),
  L('w-mic-dog', 'micOn', 'dog', '🎤 {app} is on your mic. I heard nothing. I hear everything.', 'listen'),
  L('w-mic-dragon', 'micOn', 'dragon', '🎤 {app} is on the mic. shall I breathe quietly?', 'listen'),
  L('w-mic-duck', 'micOn', 'duck', "🎤 {app}'s got the mic. no quacking. from me.", 'listen'),
  L('w-mic-penguin', 'micOn', 'penguin', '🎤 {app} is on the mic. flippers over ears.', 'listen'),
  L('w-mic-frog', 'micOn', 'frog', '🎤 {app} has the mic. ribbit withheld.', 'listen'),
  L('w-mic-slime', 'micOn', 'slime', "🎤 {app} is using the mic. I'll stay goo-iet.", 'listen'),
  L('w-mic-bunny', 'micOn', 'bunny', '🎤 {app} is on the mic. ears down.', 'listen'),
  L('w-mic-hamster', 'micOn', 'hamster', '🎤 {app} has the mic. pausing the wheel.', 'listen'),
  L('w-mic-guineapig', 'micOn', 'guineapig', '🎤 {app} has the mic. no wheeking. very hard.', 'listen'),
  L('w-mic-kangaroo', 'micOn', 'kangaroo', '🎤 {app} has the mic. ears up, hops on hold.', 'listen'),
  L('w-mic-lyrebird', 'micOn', 'lyrebird', "🎤 {app} has the mic. I'm listening too. not copying. promise.", 'listen'),
  L('w-mic-cockatoo', 'micOn', 'cockatoo', "🎤 {app} has the mic. beak shut. not a peep. well, maybe one.", 'listen'),

  // mic off
  L('w-micoff-01', 'micOff', 'any', "mic's off 🎤"),
  L('w-micoff-02', 'micOff', 'any', '🎤 off. you may now say the thing you were holding in.'),

  // camera on
  L('w-cam-01', 'cameraOn', 'any', "📷 Camera's on in {app}. Fix your hair? 💇"),
  L('w-cam-02', 'cameraOn', 'any', '📷 {app} can see you. sitting up straight is free.'),
  L('w-cam-03', 'cameraOn', 'any', "📷 camera's live in {app}. I'll stay out of frame."),
  L('w-cam-cat', 'cameraOn', 'cat', "📷 {app} has the camera. I'm not photogenic before noon."),
  L('w-cam-dog', 'cameraOn', 'dog', "📷 camera's on in {app}. everyone can see you. say hi for me!", 'wave'),
  L('w-cam-dragon', 'cameraOn', 'dragon', '📷 {app} is filming. I look better in firelight.'),
  L('w-cam-duck', 'cameraOn', 'duck', "📷 camera on in {app}. wet feathers, bad angle, I'm out."),
  L('w-cam-penguin', 'cameraOn', 'penguin', '📷 {app} sees you. formal wear, as always.'),
  L('w-cam-frog', 'cameraOn', 'frog', "📷 {app}'s camera is on. I'd blink but I don't have to."),
  L('w-cam-slime', 'cameraOn', 'slime', "📷 camera's on in {app}. I don't have a good side. I'm a circle."),
  L('w-cam-bunny', 'cameraOn', 'bunny', '📷 {app} is watching. ears up, chin up.'),
  L('w-cam-hamster', 'cameraOn', 'hamster', "📷 camera's on in {app}. cheeks: full. not ready."),
  L('w-cam-guineapig', 'cameraOn', 'guineapig', "📷 {app} is watching. I froze. that's my best side."),
  L('w-cam-kangaroo', 'cameraOn', 'kangaroo', "📷 camera's on in {app}. standing tall. the joey's hiding."),
  L('w-cam-lyrebird', 'cameraOn', 'lyrebird', "📷 camera's on in {app}. tail preened. this is my best side."),
  L('w-cam-cockatoo', 'cameraOn', 'cockatoo', "📷 camera's on in {app}. crest up. ready for my close-up."),

  // camera on, kid mode
  L('w-camkid-01', 'cameraOnKid', 'any', "📷 camera's on in {app}! big smile 😊"),
  L('w-camkid-02', 'cameraOnKid', 'any', '📷 {app} turned the camera on. wave! 👋', 'wave'),
  L('w-camkid-dog', 'cameraOnKid', 'dog', "📷 camera's on in {app}! say hi for me 👋", 'wave'),

  // screen share likely (said only if the pet is not already hiding; shy mode normally wins)
  L('w-share-01', 'screenShare', 'any', "sharing your screen? I'll go. I don't want to be a meme."),
  L('w-share-02', 'screenShare', 'any', "meeting time. I'll be behind the dock."),
  L('w-share-cat', 'screenShare', 'cat', "screen share? I know when I'm not wanted. (I'm always wanted.)"),
  L('w-share-slime', 'screenShare', 'slime', 'screen share? I can go flat. nobody will see me. probably.'),

  // battery
  L('w-bat20-01', 'battery20', 'any', "btw battery's at {percent}% 🔋. I'm not saying panic. Gerald is panicking."),
  L('w-bat20-02', 'battery20', 'any', 'btw {percent}% battery 🔋. a charger would be a kindness.'),
  L('w-bat20-dog', 'battery20', 'dog', "btw battery's at {percent}% 🔋. I fetched this news for you."),
  L('w-bat20-hamster', 'battery20', 'hamster', "battery's at {percent}% 🔋. I could run the wheel? no? okay."),
  L('w-bat20-guineapig', 'battery20', 'guineapig', "battery's at {percent}% 🔋. a snack fixes me. try a charger."),
  L('w-bat20-kangaroo', 'battery20', 'kangaroo', "battery's at {percent}% 🔋. fewer boings till we charge, mate."),
  L('w-bat20-lyrebird', 'battery20', 'lyrebird', "battery's at {percent}% 🔋. I can do the low battery beep. want to hear?"),
  L('w-bat20-cockatoo', 'battery20', 'cockatoo', "battery's at {percent}% 🔋. charger, charger! I'll keep saying it."),
  L('w-bat10-01', 'battery10', 'any', '{percent}% battery 🔋. okay. now panicking. a bit.'),
  L('w-bat10-02', 'battery10', 'any', 'battery {percent}% 🔋. plug in, or we both nap.'),
  L('w-bat10-cat', 'battery10', 'cat', "{percent}% 🔋. I'd help but I have no thumbs. plug in."),
  L('w-batfull-01', 'batteryFull', 'any', 'fully charged, you can unplug ⚡'),
  L('w-batfull-02', 'batteryFull', 'any', '100% ⚡. unplug it. let it live a little.'),
  L('w-batfull-dragon', 'batteryFull', 'dragon', 'fully charged ⚡. I could have done that faster. with fire.'),

  // thermal
  L('w-hot-01', 'thermal', 'any', "it's getting toasty in here 🔥. close a tab or twelve?"),
  L('w-hot-dragon', 'thermal', 'dragon', "it's getting toasty in here 🔥. and that's coming from me."),
  L('w-hot-dragon-2', 'thermal', 'dragon', '🔥 your laptop is hotter than my breath right now. impressive. concerning.'),
  L('w-hot-penguin', 'thermal', 'penguin', "it's getting toasty 🔥. not a penguin climate. close something?"),
  L('w-hot-slime', 'thermal', 'slime', "it's getting toasty 🔥. I'm melting a little. close a tab?"),

  // long session
  L('w-long-01', 'longSession', 'any', "btw you've been at it {duration}. water? window? 20 s of staring at nothing?", 'stretch'),
  L('w-long-02', 'longSession', 'any', '{duration} straight. stretch break: shoulders down, jaw loose, look far away.', 'stretch'),
  L('w-long-cat', 'longSession', 'cat', "{duration} of typing. I've stretched four times. your turn.", 'stretch'),
  L('w-long-frog', 'longSession', 'frog', '{duration} at the desk. hop up. hop down. hop up.', 'stretch'),

  // agent recap ({recap} is built by agent-recap.ts)
  L('w-recap-01', 'agentRecap', 'any', '{recap}'),
  L('w-recap-02', 'agentRecap', 'any', 'btw {recap}. go you.'),
  L('w-recap-dog', 'agentRecap', 'dog', '{recap} good human. good agent.'),

  // security (mac only, weekly)
  L('w-sec-fw-01', 'securityFirewall', 'any', "btw your firewall is off. not my business. but I live here 🏠"),
  L('w-sec-fv-01', 'securityFileVault', 'any', 'btw FileVault is off, so the disk is not encrypted. not nagging. mentioning. once a week. 🏠'),

  // time of day (default off)
  L('w-morning-01', 'morning', 'any', 'morning ☀️. coffee first, then world.'),
  L('w-morning-02', 'morning', 'any', "morning! the cursor's where you left it."),
  L('w-morning-duck', 'morning', 'duck', 'morning ☀️. the pond is open.'),
  L('w-wrap-01', 'wrapUp', 'any', 'wrap up? 🌇'),
  L('w-wrap-02', 'wrapUp', 'any', "it's past {time}. wrap up? 🌇 it'll still be there tomorrow."),
  L('w-wrap-cat', 'wrapUp', 'cat', 'past {time}. wrap up? 🌇 the keyboard is mine after dark.'),

  // facts and tips ({fact} comes from facts-data.ts)
  L('w-fact-01', 'fact', 'any', 'btw {fact}'),
  L('w-fact-02', 'fact', 'any', 'did you know? {fact}'),
  L('w-fact-03', 'fact', 'any', 'fun fact: {fact} 🧠'),
  L('w-tip-01', 'perchTip', 'any', '{fact}'),

  // keepwatch missing (mac, once)
  L('w-kw-01', 'keepwatchTip', 'any', 'Install Keepwatch for mic/camera alerts. free, local, no permissions.'),
];
