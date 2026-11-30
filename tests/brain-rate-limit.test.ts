import { describe, it, expect } from 'vitest';
import { RateLimiter, HOUR_MS } from '../src/main/brain/rate-limit.js';

function clock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('RateLimiter', () => {
  it('enforces the minimum gap', () => {
    const c = clock();
    const rl = new RateLimiter({ minGapMs: 5000, maxPerHour: 100, now: c.now });
    expect(rl.take()).toBe(true);
    expect(rl.take()).toBe(false);
    c.advance(4999);
    expect(rl.allowed()).toBe(false);
    c.advance(1);
    expect(rl.take()).toBe(true);
  });

  it('caps requests per rolling hour', () => {
    const c = clock(1_000_000);
    const rl = new RateLimiter({ minGapMs: 0, maxPerHour: 3, now: c.now });
    expect(rl.take()).toBe(true);
    c.advance(1000);
    expect(rl.take()).toBe(true);
    c.advance(1000);
    expect(rl.take()).toBe(true);
    expect(rl.take()).toBe(false);
    expect(rl.usedThisHour()).toBe(3);
    // just before the first stamp leaves the window: still blocked
    c.advance(HOUR_MS - 2000 - 1);
    expect(rl.allowed()).toBe(false);
    // once the first stamp is older than an hour, one slot frees up
    c.advance(2);
    expect(rl.take()).toBe(true);
    expect(rl.take()).toBe(false);
  });

  it('uses the injected clock only', () => {
    const c = clock(42);
    const rl = new RateLimiter({ minGapMs: 10, maxPerHour: 10, now: c.now });
    rl.take();
    c.advance(10);
    expect(rl.take()).toBe(true);
    expect(rl.usedThisHour()).toBe(2);
  });

  it('configure() changes the cap on the fly; reset() clears', () => {
    const c = clock();
    const rl = new RateLimiter({ minGapMs: 0, maxPerHour: 1, now: c.now });
    expect(rl.take()).toBe(true);
    expect(rl.take()).toBe(false);
    rl.configure({ maxPerHour: 2 });
    expect(rl.take()).toBe(true);
    rl.configure({ maxPerHour: 0 });
    expect(rl.allowed()).toBe(false);
    rl.reset();
    rl.configure({ maxPerHour: 1 });
    expect(rl.take()).toBe(true);
  });
});
