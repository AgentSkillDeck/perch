/**
 * The hook script Claude Code runs (written to <userData>/agent-hooks/perch-agent-hook.cjs on install and on every
 * start of the hook server). It runs under the user's own Node.js (found when the hooks are turned on): Perch's
 * binary can't run scripts, its runAsNode fuse is off (electron-builder.yml, review L13). Plain CommonJS, no
 * dependencies, any Node version Claude Code itself would run on.
 *
 * It FAILS OPEN on every path: no config, no socket, a refused connection, a malformed reply, a timeout, anything at
 * all, and it prints nothing and exits 0, so Claude Code carries on exactly as without Perch (its own prompt in the
 * terminal decides). It prints an "allow" only when Perch relays a click on Allow.
 *
 * Only a trimmed copy of the event goes to Perch: the session id, the folder, the tool name and a few short
 * tool_input fields. Never the prompt, the transcript or the assistant's messages.
 */

/** File names inside the hook directory. The script name doubles as the marker that finds Perch's own hooks. */
export const HOOK_SCRIPT_NAME = 'perch-agent-hook.cjs';
export const HOOK_CONFIG_NAME = 'perch-agent-hook.json';

/** How long a permission request may wait on the bubble before the script gives up (the terminal prompt stays). */
export const PERMISSION_WAIT_MS = 170_000;
/** Claude Code's timeout for the PermissionRequest hook (seconds); a little longer than the script's own wait. */
export const PERMISSION_HOOK_TIMEOUT_S = 180;

export const HOOK_SCRIPT_SOURCE = String.raw`'use strict';
// Perch agent hook. Written by Perch (https://github.com/AgentSkillDeck/perch); remove it from the Den, Coding agents.
// Fails open: on any problem it prints nothing and exits 0, so Claude Code's own prompt decides.
var fs = require('fs');
var net = require('net');
var path = require('path');
var KEYS = ['command', 'description', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'subagent_type'];
var done = false;
function finish(out) {
  if (done) return;
  done = true;
  if (out) process.stdout.write(out + '\n', function () { process.exit(0); });
  else process.exit(0);
}
process.on('uncaughtException', function () { finish(''); });
// Perch's own smart-reply calls to claude -p are not the user's sessions
if (process.env.PERCH_BRAIN === '1') finish('');
var hardStop = setTimeout(function () { finish(''); }, 5000);
var chunks = [];
var size = 0;
process.stdin.on('data', function (c) {
  size += c.length;
  if (size > 1048576) return finish('');
  chunks.push(c);
});
process.stdin.on('error', function () { finish(''); });
process.stdin.on('end', function () {
  var input, cfg;
  try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return finish(''); }
  try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'perch-agent-hook.json'), 'utf8')); } catch (e) { return finish(''); }
  if (!input || typeof input !== 'object' || !cfg || typeof cfg.socket !== 'string' || typeof cfg.token !== 'string') return finish('');
  var name = input.hook_event_name;
  var ev = { hook_event_name: name, session_id: input.session_id, cwd: input.cwd };
  if (name === 'PermissionRequest') {
    ev.tool_name = input.tool_name;
    var ti = {};
    var src = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
    for (var i = 0; i < KEYS.length; i++) {
      var v = src[KEYS[i]];
      if (typeof v === 'string' && v) ti[KEYS[i]] = v.slice(0, 400);
    }
    ev.tool_input = ti;
  }
  if (name === 'Notification') ev.notification_type = input.notification_type;
  var waitMs = name === 'PermissionRequest' ? Math.max(1000, Math.min(Number(cfg.waitMs) || 0, 600000)) : 3000;
  clearTimeout(hardStop);
  setTimeout(function () { finish(''); }, waitMs);
  var sock = net.createConnection(cfg.socket);
  var reply = '';
  sock.setEncoding('utf8');
  sock.on('error', function () { finish(''); });
  sock.on('connect', function () {
    sock.write(JSON.stringify({ v: 1, token: cfg.token, event: ev }) + '\n');
    if (name !== 'PermissionRequest') sock.end();
  });
  sock.on('data', function (d) {
    reply += d;
    if (reply.length > 4096) return finish('');
    var nl = reply.indexOf('\n');
    if (nl < 0) return;
    var r;
    try { r = JSON.parse(reply.slice(0, nl)); } catch (e) { return finish(''); }
    sock.destroy();
    if (r && r.decision === 'allow') {
      return finish(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }));
    }
    if (r && r.decision === 'deny') {
      return finish(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denied from Perch.' } } }));
    }
    finish('');
  });
  sock.on('close', function () { finish(''); });
});
`;
