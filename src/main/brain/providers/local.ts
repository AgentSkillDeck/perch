/**
 * Local fallback marker. Always available; `ask` throws so the Brain returns null
 * and the caller uses its local quips.
 */
import type { ProviderStatus } from '../../../shared/brain-types.js';
import type { BrainProvider } from './types.js';
import { ProviderUnavailable } from './types.js';

export class LocalProvider implements BrainProvider {
  readonly id = 'local' as const;
  readonly name = 'Local quips';

  async detect(): Promise<ProviderStatus> {
    return { id: this.id, name: this.name, available: true, detail: 'built in' };
  }

  async ask(): Promise<string> {
    throw new ProviderUnavailable('local provider has no model');
  }
}
