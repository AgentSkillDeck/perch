# Contributing to Perch

Thanks for wanting to help! Bug reports, ideas and pull requests are all welcome.

## Licence of contributions

Perch is licensed under GPL-3.0-or-later with a small [platform SDK linking exception](LICENSE-EXCEPTION.md) under GPL section 7. By sending a contribution, you agree it's licensed under those same terms: GPL-3.0-or-later plus that exception. This keeps Perch able to ship on stores such as Steam.

Please only send work you have the right to share, and keep any third-party credits (sounds, models, code) with it.

## Before you open a pull request

- Run `npm run typecheck` and `npx vitest run`.
- Keep Perch light: no extra per-frame work, and idle CPU unchanged.
- Nothing about the user leaves the computer. No telemetry and no analytics. The only network call Perch makes by default is the update check (the spell checker is off and no dictionary is downloaded: src/main/spellcheck.ts); anything new that touches the network is off by default and goes in the README's "What Perch connects to".
- Copy is short and warm, with Australian/British spelling.

The Perch name, logo and pet names are covered by [TRADEMARKS.md](TRADEMARKS.md).
