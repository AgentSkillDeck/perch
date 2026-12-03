/**
 * Den › Report a bug (src/main/bug-report.ts): the user writes what happened, reads exactly what goes with it, and
 * opens a GitHub issue (or copies the report). Nothing is sent by Perch.
 */
import type { BugReportApi } from '../../shared/bug-report.js';

const $ = (id: string) => document.getElementById(id)!;

export interface ReportPane {
  /** the pane was shown: refresh the preview */
  shown(): void;
}

export function initReport(): ReportPane {
  const api = (window as unknown as { perchBugReport?: BugReportApi }).perchBugReport;
  const desc = $('report-desc') as HTMLTextAreaElement;
  const preview = $('report-preview');
  const status = $('report-status');
  const idle = status.textContent ?? '';
  let timer: number | null = null;
  const say = (text: string) => {
    status.textContent = text;
    if (timer !== null) clearTimeout(timer);
    timer = window.setTimeout(() => (status.textContent = idle), 8000);
  };
  const refresh = () => {
    if (!api) return;
    void api.preview().then((t) => (preview.textContent = t.replace('_(describe what you saw and what you expected)_', desc.value.trim() || '(your description goes here)')));
  };
  desc.addEventListener('input', () => {
    const head = preview.textContent ?? '';
    const i = head.indexOf('### System');
    if (i > 0) preview.textContent = `### What happened\n${desc.value.trim() || '(your description goes here)'}\n\n${head.slice(i)}`;
  });
  $('report-open').addEventListener('click', () => {
    if (!api) return;
    void api.open(desc.value).then((r) => {
      say(r.clipboard ? 'Opened GitHub. The log was too long for the link, so the full report is on your clipboard: paste it into the issue.' : 'Opened GitHub in your browser. Check it and press Submit there.');
    });
  });
  $('report-copy').addEventListener('click', () => {
    if (!api) return;
    void api.copy(desc.value).then(() => say('Copied. Paste it into an email or message.'));
  });
  return { shown: refresh };
}
