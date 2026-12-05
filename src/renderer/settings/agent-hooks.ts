/**
 * Den › Coding agents › Answer from Perch. The switch never flips on its own: main asks first (a dialog), and the
 * switch then shows what actually happened. Off removes Perch's hooks (and only Perch's).
 */
import { hooksStatusLine, type AgentHooksApi, type AgentHooksView } from '../../shared/agent-hooks.js';

export function initAgentHooks(api: AgentHooksApi | undefined, $: <T extends HTMLElement>(id: string) => T): { refresh(): void } {
  const sw = $<HTMLInputElement>('agentHooks');
  const status = $('agentHooksStatus');
  const remove = $<HTMLButtonElement>('agentHooksRemove');
  if (!api) {
    sw.disabled = true;
    return { refresh() {} };
  }
  let busy = false;
  const show = (v: AgentHooksView | null) => {
    if (!v) return;
    sw.checked = v.on;
    sw.dataset.unsupported = v.supported ? '' : '1';
    if (!v.supported) sw.disabled = true;
    for (const el of document.querySelectorAll('.agent-hooks-file')) el.textContent = v.file;
    status.textContent = v.message ? `${v.message} ${hooksStatusLine(v)}` : hooksStatusLine(v);
    // hooks left behind with the switch off (a reset, another copy of Perch): one click takes them out
    remove.hidden = v.on || v.state === 'absent' || v.state === 'unreadable';
  };
  const run = async (p: Promise<AgentHooksView | null>) => {
    busy = true;
    sw.disabled = true;
    remove.disabled = true;
    try {
      show(await p);
    } finally {
      busy = false;
      sw.disabled = sw.dataset.unsupported === '1';
      remove.disabled = false;
    }
  };
  sw.addEventListener('change', () => {
    const want = sw.checked;
    sw.checked = !want; // stays as it was until main says otherwise
    if (busy) return;
    void run(want ? api.enable() : api.disable());
  });
  remove.addEventListener('click', () => {
    if (!busy) void run(api.disable());
  });
  const refresh = () => {
    if (!busy) void api.status().then(show);
  };
  refresh();
  return { refresh };
}
