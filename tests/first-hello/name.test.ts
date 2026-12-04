import { describe, expect, it } from 'vitest';
import { isNameQuestion, nameReply } from '../../src/shared/first-hello.js';

describe('first hello: the pet knows its name', () => {
  it('answers with the name it is given, the Den note only the first time', () => {
    expect(nameReply('Pip', true)).toBe("I'm Pip! You can give me a new name in the Den.");
    expect(nameReply('Pip', false)).toBe("I'm Pip!");
    expect(nameReply('Biscuit', true)).toContain('Biscuit');
  });

  it('spots the usual ways of asking', () => {
    for (const q of [
      'what is your name?',
      "What's your name",
      'whats ur name',
      'hey what’s your name?',
      'Who are you?',
      'do you have a name',
      'what should I call you',
      'what do I call you?',
      'your name?',
      'so whats your name',
    ]) {
      expect(isNameQuestion(q), q).toBe(true);
    }
  });

  it('leaves everything else to the usual replies', () => {
    for (const q of ['hi', 'my name is Sam', 'what is my name', 'i love your name', 'what is the name of that song', 'dance', '', 'who are you going to vote for in the big election next year honestly']) {
      expect(isNameQuestion(q), q).toBe(false);
    }
  });
});
