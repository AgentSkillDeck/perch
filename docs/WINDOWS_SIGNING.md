# Windows: signing and smoke tests

Research item #8 ("Windows, verified and signed", design/research/next-level-love-and-donate.md). This page covers:

- what is already wired up;
- the steps to follow once a certificate exists;
- how to check that a release really is signed.

Nothing here needs a code change: signing switches on when the secrets exist.

## What is wired up

| Piece | Where | Without secrets |
|---|---|---|
| `--smoke-test[=N]` launch flag | `src/main/smoke.ts`, `src/shared/smoke.ts` | n/a |
| CI smoke test, Windows x64 and Linux x64 | `.github/workflows/ci.yml` and `scripts/smoke-test.sh` | runs on every push |
| Optional signing in the release build | `.github/workflows/release.yml` and `scripts/release/win-signing.mjs` | unsigned build, as before |
| Signature check after signing | release.yml, step "Verify Windows signatures" | skipped |

### The smoke test

`Perch.exe --smoke-test=5` does the following:

- starts Perch with a throwaway profile in the temp folder (your real settings are never touched, and a Perch that is already running is not disturbed);
- waits for the pet overlay to load;
- stays up 5 seconds, then quits with exit code 0.

In smoke mode Perch does not check for updates and does not start the mic and camera watch.

If something goes wrong, the exit code says what:

| Exit code | Meaning |
|---|---|
| 0 | The overlay loaded and Perch quit cleanly |
| 2 | No overlay page loaded within 90 s |
| 3 | An overlay renderer crashed |
| 4 | Startup failed (where Perch would normally show "Perch could not start") |
| 5 | Perch was asked to quit but was still running 30 s later |

`scripts/smoke-test.sh <exe> [args]` wraps the run. It sets `PERCH_SMOKE_RESULT` so Perch writes a JSON result file, because a GUI `.exe` does not always hand its stdout to the console. It then checks both the exit code and the file. CI uploads `smoke.log` and `smoke-result.json` when a run fails.

The CI runners have no GPU, so the run passes `--enable-unsafe-swiftshader` to let WebGL fall back to software. Linux runs under Xvfb with `--ozone-platform=x11`.

To try it yourself on Windows:

```powershell
npm ci; npm run build; npx electron-builder --win --x64 --dir
$env:PERCH_SMOKE_RESULT = "$PWD\smoke-result.json"
Start-Process dist\win-unpacked\Perch.exe -ArgumentList '--smoke-test=5' -Wait -PassThru | Select-Object ExitCode
Get-Content smoke-result.json
```

**The smoke test is not a hardware test.** It proves the app starts and draws on a clean Windows Server VM. It cannot test click-through, the tray, the installer, toasts or the mic. Those need the real-hardware pass below.

## Choosing how to sign

You need **one** of the following. Azure Trusted Signing is the recommended path.

### 1. Azure Trusted Signing (recommended)

Microsoft's managed signing service. You never handle a private key; electron-builder calls it from CI.

- **Cost:** a monthly fee, with no hardware token. At the time of writing the Basic tier was about US$10 a month. Check the current price on the Azure pricing page before you sign up.
- **Eligibility:** limited by country and, for organisations, by verifiable business history. Individual developers were accepted in some countries only. Check the current list first. If you can't use it, go to option 2.
- Microsoft has been renaming the product, so the portal may call it "Artifact Signing". The electron-builder options and the `TrustedSigning` PowerShell module keep the old name.

### 2. A standard (OV or EV) certificate as a .pfx

electron-builder signs with a `.pfx` file and its password.

- **Caveat:** since mid-2023 the CA/Browser Forum rules require new code-signing keys to live in hardware (a USB token or a cloud HSM). Most CAs therefore no longer give you an exportable `.pfx`.
  - The `.pfx` path works only for an older certificate that was issued as a file.
  - Some cloud-HSM vendors can give you one too. Ask before you buy.
- Cloud-HSM services (for example SSL.com eSigner, DigiCert KeyLocker or Certum SimplySign) need a custom sign script through electron-builder's `win.signtoolOptions.sign`. That is not wired up yet; see "Follow-ups".
- An EV certificate no longer skips SmartScreen's reputation check [verify against Microsoft's current SmartScreen docs]. With any certificate, the warning fades as signed downloads build reputation.

## Steps for Azure Trusted Signing

Do these in the Azure portal as the account owner. The coordinator and agents cannot do them, because each one needs an account, a payment method or an identity check.

1. **Get an Azure subscription** with a payment method.
2. **Register the resource provider.** In the subscription, go to *Resource providers* and register `Microsoft.CodeSigning`.
3. **Create a Trusted Signing account.**
   - Choose a region and note its **endpoint**, for example `https://eus.codesigning.azure.net/` for East US.
   - Note the **account name**.
4. **Complete identity validation** (*Identity validation › New › Public*).
   - Microsoft checks your legal name or organisation. This can take days.
   - The validated name becomes the certificate's subject, which is the **publisher name** users see.
5. **Create a certificate profile** of type *Public Trust* and link it to the validation. Note the **profile name**.
6. **Create an app registration** for CI.
   - In Microsoft Entra ID, create an app registration, for example `perch-release-signing`, then add a **client secret**.
   - Note the **tenant ID**, the **client ID** and the secret value. The secret is shown once, so copy it straight into GitHub (step 8).
   - Write the secret's expiry date in your calendar.
7. **Give the app permission to sign.**
   - On the Trusted Signing account (or just the certificate profile), open *Access control (IAM)*.
   - Add the role **Trusted Signing Certificate Profile Signer** for the app from step 6.
8. **Add the GitHub settings** in the repo, under *Settings › Secrets and variables › Actions*:

   | Kind | Name | Value |
   |---|---|---|
   | Secret | `AZURE_TENANT_ID` | Tenant ID from step 6 |
   | Secret | `AZURE_CLIENT_ID` | Client ID from step 6 |
   | Secret | `AZURE_CLIENT_SECRET` | The client secret from step 6 |
   | Variable | `AZURE_TRUSTED_SIGNING_ENDPOINT` | Endpoint from step 3 |
   | Variable | `AZURE_TRUSTED_SIGNING_ACCOUNT` | Account name from step 3 |
   | Variable | `AZURE_TRUSTED_SIGNING_PROFILE` | Profile name from step 5 |
   | Variable | `AZURE_TRUSTED_SIGNING_PUBLISHER` | The validated name, **exactly** as in the certificate subject's CN |

   The four variables are not secret, but they may be stored as secrets too; `release.yml` reads them from `vars.`.

9. **Do a test release** with a pre-release tag (see docs/RELEASING.md), then check that:
   - the "Package" step logs `Windows signing: azure`;
   - the "Verify Windows signatures" step lists the installer and `Perch.exe` as `Valid`, with your name.

If only some of the seven settings exist, the build warns `Azure Trusted Signing is only partly configured (missing: …)` and stays unsigned. It never fails because signing is missing.

## Steps for a .pfx certificate

1. Buy the certificate and get it as a `.pfx` (PKCS#12) file with a password.
2. Base64-encode it.
   - macOS and Linux: `base64 -i perch.pfx | pbcopy`
   - Windows: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("perch.pfx")) | Set-Clipboard`
3. Add two repo **secrets**: `WIN_CSC_LINK` (the base64 text) and `WIN_CSC_KEY_PASSWORD`.
4. Do a test release. The log says `Windows signing: certificate`, and the verify step shows `Valid`.

If the Azure settings are also complete, Azure wins.

## How the release workflow handles the secrets

- Secrets reach only the `win-x64` and `win-arm64` jobs; the Linux jobs get empty values.
- Secrets are passed only as environment variables on the "Package" step.
- `scripts/release/win-signing.mjs` decides the mode and writes:
  - the non-secret electron-builder flags (`-c.win.azureSignOptions.*`);
  - a list of `export NAME="$PERCH_NAME"` lines.

  Neither file contains a secret value, and nothing is echoed to the log.
- After signing, `Get-AuthenticodeSignature` must report `Valid` for the installer and the unpacked `Perch.exe`, or the job fails.
- macOS signing is unchanged: it happens on the maintainer's Mac with scripts/release/mac.sh.

## Once signed builds ship: keep the publisher name

- When a build is signed, electron-builder writes the publisher name into `resources/app-update.yml`.
- From then on, electron-updater accepts an update only if the new installer is signed by **the same publisher name**.
- Consequences:
  - **Never let the certificate lapse** between releases. An unsigned update is rejected by every signed install, and users would have to reinstall by hand.
  - **If the validated name changes** (for example, you move from a personal name to a company), ship one release that lists both names, then switch. Pass both names to `publisherName`, which accepts a list for a standard certificate. Check how this works with Azure before relying on it.
  - **Going from unsigned to signed is fine.** Today's unsigned installs have no publisher name and accept the first signed update.
- Timestamping is on by default, through `timestamp.acs.microsoft.com` for Azure and the CA's server for a `.pfx`. Signed builds stay valid after the certificate expires.

## Real-hardware pass (before telling anyone "Windows works")

Run this on real Windows 10 and Windows 11 machines (not only CI), with the **signed** installer:

- [ ] The installer downloads in Edge with no "unrecognised app" block, or a softer one once reputation builds. Write down exactly what SmartScreen says.
- [ ] NSIS install, launch, uninstall, and reinstall over an existing install.
- [ ] Tray icon: left click opens the popover, right click opens the menu, double click opens the Den.
- [ ] Click-through: the desktop and other windows are clickable everywhere except on the pet. Drag and throw the pet.
- [ ] Launch at login (the Den toggle), then sign out and back in.
- [ ] Toast notifications (agent waiting, mic on). They need the Start Menu shortcut with the app ID, which the installer creates.
- [ ] Coding-agent poller (PowerShell `Get-CimInstance`): CPU stays low, and the agents are seen.
- [ ] Mic and camera watch (the ConsentStore registry keys) and push-to-talk.
- [ ] High DPI (150% and 200%), two monitors, and a taskbar on the side or the top.
- [ ] Auto-update from the previous signed version to this one.
- [ ] `Perch.exe --smoke-test=5` from the installed folder returns 0.

Write what you find in the release notes. Ship Windows as "beta" with a feedback link until this list is clean.

## Follow-ups

- A `win.signtoolOptions.sign` hook for cloud-HSM certificates (eSigner, KeyLocker), if option 2 is chosen.
- Add a mac smoke test to CI once the CI mac build is signed. An unsigned arm64 `.app` is killed on launch, so it can't be smoke-tested as it is.
- A Linux distro pass (Ubuntu 24.04 with GNOME on Wayland through XWayland, and KDE), matching the Windows list.
