/**
 * Loads resources/helplines.json (safety.md §3.3) and returns only verified entries.
 * Resolved like resources/pets in packs.ts: process.resourcesPath when packaged,
 * app.getAppPath()/resources in dev. Links from this file are the only ones the
 * Resources panel may open; never from model output.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface Helpline {
  name: string;
  call?: string;
  text?: string;
  url?: string;
  verified?: boolean;
}

export interface HelplinesFile {
  reviewedBy: string | null;
  reviewedAt: string | null;
  default: Helpline;
  regions: Record<string, Helpline[]>;
  unverified_do_not_ship?: Record<string, Helpline[]>;
}

export interface HelplinesForRegion {
  region: string;
  /** verified entries for the region (may be empty) */
  lines: Helpline[];
  /** always present: findahelpline.com */
  fallback: Helpline | null;
  reviewed: boolean;
}

export function helplinesPath(opts: { packaged: boolean; resourcesPath?: string; appPath: string }): string {
  return opts.packaged && opts.resourcesPath ? path.join(opts.resourcesPath, 'helplines.json') : path.join(opts.appPath, 'resources', 'helplines.json');
}

/** Pure selection: only `verified: true` entries render. */
export function selectHelplines(data: HelplinesFile | null, region: string | undefined): HelplinesForRegion {
  const code = (region ?? '').toUpperCase();
  if (!data) return { region: code, lines: [], fallback: null, reviewed: false };
  const lines = (data.regions?.[code] ?? []).filter((h) => h && h.verified === true && typeof h.name === 'string');
  const fallback = data.default && data.default.verified === true ? data.default : null;
  return { region: code, lines, fallback, reviewed: !!data.reviewedBy };
}

export class Helplines {
  private data: HelplinesFile | null = null;

  constructor(
    private readonly file: string,
    private readonly readFileFn: (f: string) => Promise<string> = (f) => readFile(f, 'utf8'),
  ) {}

  async load(): Promise<HelplinesFile | null> {
    try {
      const parsed = JSON.parse(await this.readFileFn(this.file)) as HelplinesFile;
      this.data = parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      this.data = null;
    }
    return this.data;
  }

  forRegion(region: string | undefined): HelplinesForRegion {
    return selectHelplines(this.data, region);
  }

  get reviewed(): boolean {
    return !!this.data?.reviewedBy;
  }
}

/** Convenience for main: resolve the path from Electron's app object. */
export function helplinesFromApp(app: { isPackaged: boolean; getAppPath(): string }): Helplines {
  return new Helplines(helplinesPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }));
}
