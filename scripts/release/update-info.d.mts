// Types for tests/release-assets.test.ts (the script itself is plain ESM for `node`).
export interface FeedFile {
  url: string;
  sha512: string;
  size: number;
}
export function orderFiles(files: FeedFile[]): FeedFile[];
export function buildYml(version: string, files: FeedFile[], releaseDate?: string): string;
