# Z·SWITCH (zcode-switch)

[简体中文](README.md) ｜ **English**

A Tauri 2 desktop tool for one-click switching between multiple ZCode accounts, with live quota display. Only the login identity changes — projects, sessions, settings and plugins all stay untouched.

![screenshot](docs/screenshot.png)

## Features

- **Save / switch accounts**: one-click login switching; the current login is auto-preserved before any switch — accounts are never lost
- **Add accounts**: OAuth login for new accounts (BigModel / z.ai entries), never touching the current login; uses the system browser by default (cancellable, with reopen/copy link), or an in-app login window selectable in Settings
- **Account search**: filter the list by name, email, identity or provider; Esc clears it. Claim all and refresh still cover every account
- **Quota display**: inline plan quota and reset time per account row, multi-plan grouping
- **Claim promotions**: one-click claim for eligible promotions, with a plan picker when one account has several eligible plans; "Auto claim" toggle (off by default) checks and claims periodically — manual actions take priority
- **Activity center**: the inline activity strip and the "Activities" dialog list claimable, claimed, pending and expired promotions with their effective times; an optional "Activity probing" toggle (off by default) polls for new deliveries periodically and notifies on new activity; an optional "Auto-claim when effective" toggle (off by default) claims once an entitlement takes effect, independently of "Auto claim"
- **Diagnostic log**: every refresh / probe writes one sanitized summary line; Settings can export a diagnostics JSON in one click to troubleshoot missing promotions
- **Encrypted import / export**: `.zsb` bundle, PBKDF2(100k) + AES-256-GCM password encryption
- **Bilingual UI (中文 / English)**: one-click switch in Settings — main window, tray, error messages and CLI output all covered; first run follows your OS language
- **Connectivity diagnostics**: test reachability of login and backend hosts from Settings, direct or through the entered proxy (HEAD requests only; no settings change)
- **Tray / autostart / CLI automation**

### Magpie integration

The optional [Magpie provider plugin](magpie-plugin/README.md#english) reads selected
saved accounts without copying credentials or switching the active ZCode login.
Install it from the local `magpie-plugin/` subdirectory; see its installation and
security notes. Provider ID: `zcode-switch` (separate from community `zcode`).

Alternatively, download `zcode-switch-magpie-plugin-<tag>.zip` or `.tar.gz` from
[Releases](https://github.com/Yuuqq/zcode-switch/releases), verify its SHA-256
against `checksums-magpie-plugin-<tag>.txt`, and extract it. Install the extracted
folder with `magpie plugin add /abs/path/zcode-switch-magpie-plugin` (use an
absolute path, or `./zcode-switch-magpie-plugin` from its parent directory).
Keep the extracted folder in place while using the plugin.

Settings › Magpie plugin setup & diagnostics links the plugin ZIP for the running app version, shows copyable install steps, and runs read-only checks: decryptable/usable snapshot counts in the account library, `magpie` CLI on PATH, the Magpie config directory, and Node version (20+ required).

## Security Design

- **Local storage, official services**: account snapshots/settings are stored locally; quota and promotion requests go to official services. Refreshing promotion eligibility (manually or in auto mode) sends `app_launch` / `app_daily_active` events to `https://zcode.z.ai/api/v1/event/report`, as the official client does. These include user/device identifiers and client environment details. No fabricated/randomized activity is added. With "Activity probing" enabled, the app also polls `marketing/touch` (activity deliveries) and `billing/current` (active plans) on the same host periodically: at most 2 accounts per round, at least 60 minutes between requests for one account and at most 20 per account per day; accounts in risk cooldown are skipped.
- **WebView CSP**: `script-src` allows `'self'`, `'unsafe-inline'`, `'unsafe-eval'`, and the configured Alibaba CDN/Aliyun script hosts for captcha. Styles allow inline content and configured CDN hosts; images allow `data:`, `blob:` and HTTPS. Connections, frames and workers use the allowlists in `src-tauri/tauri.conf.json`; `object-src` is `'none'`. Development additionally permits the local Vite HTTP/WebSocket server.
- **No account loss**: the current login is auto-preserved before switching if not yet saved; file writes go through a temp file + atomic rename
- **Path traversal protection**: account id whitelist (`[A-Za-z0-9-]`); delete/read cannot escape the account store directory
- **Encrypted export**: PBKDF2-HMAC-SHA256 (100k iterations) + AES-256-GCM, random salt/nonce; wrong password simply fails, no plaintext traces
- **Saved credentials encrypted at rest**: JWTs, OAuth access/refresh tokens and config `apiKey` values in saved accounts are encrypted with the local machine key (`enc:v1:`, AES-256-GCM), matching ZCode's local format; `ZCODE_CREDENTIAL_SECRET` overrides the key
- **Credentials decrypted locally only**: decryption is used for account operations and portable export; export files are password-encrypted
- **Login proxy**: applies only to in-app window login; accepts `http://` / `socks5://` `host:port` (no authentication, path or IPv6). System-browser login uses the browser's own network settings

## Import / export

Export one account from its menu, or export all / import `.zsb` files in Settings. CLI equivalents are listed below.

- GUI and CLI exports require a nonblank password of at least **6 characters**; imports accept any nonblank password, including old short passwords.
- The encrypted envelope remains version 1 (PBKDF2-HMAC-SHA256, 100,000 iterations; AES-256-GCM). The new version 3 payload decrypts source-local `enc:v1:` values **in memory only**, inside the password-encrypted bundle. Import restores those fields using the destination's local ZCode encryption key. Plain fields remain plain. A single-account export fails with the reason if a local encrypted field cannot be decrypted; export-all skips such accounts and reports each skipped account and reason (the CLI prints them to stderr and in its `skipped` field). If no account can be exported, no file is written.
- Account names, `createdAt`, credentials and config are retained. IDs and device identities are regenerated when needed; settings, projects and sessions are not exported. Name collisions receive suffixes, including collisions within the same batch. Duplicate credentials are skipped.
- Version 2 payloads remain readable. Legacy inner ciphertext is decrypted with the local key where possible; otherwise it is retained unchanged with a warning and may not work on this machine. Re-export on the source machine for portability. Older app versions cannot import version 3 payloads.
- Unknown versions or unsupported encryption metadata are rejected. All selected files are validated before writing. Imports stage account files and roll back newly written files on failure; skipped duplicates do not prevent importing the rest. This is an application-level transaction, not crash/power-loss recovery.

Keep your export password safe: possession of both the file and password grants access to the exported credentials.

## Promotion claim behavior

Each captcha/result is correlated with a unique attempt ID; timeouts cancel that attempt's pending verification. An already submitted HTTP request cannot be recalled, so the server may still complete it after a timeout.

“Claim all” refreshes each account's eligibility, claims up to five distinct plans per account, refreshes after every success, and shows per-account totals/status at the end. Transient network/HTTP 5xx/timeouts get up to two retries with 1s/2s backoff and an eligibility recheck; business errors are not retried. If the outcome is uncertain and the plan disappears, that account stops rather than guessing success.

Failed eligibility refreshes clear cached plans and mark them stale; auto mode never claims from stale plans. Auto cooldown deadlines persist in `~/.zcode-switch/claim-cooldowns.json` (under `ZCODE_SWITCH_HOME` when overridden) and expire at their stored deadline. Invalid/unwritable cooldown storage pauses auto mode until repaired and restarted. Auto activation-report diagnostics are recorded in the existing `logs/oauth.log` flow log under Tauri's app-local data directory and the frontend console, without changing the reported events.

When the server answers with a risk-control error (3012, "unusual activity"), the account enters a per-account risk cooldown: 15 minutes at first, doubling on repeated hits within 7 days up to 24 hours, and recovering automatically when it expires. State is kept in `~/.zcode-switch/risk-state.json`. During the cooldown the account is not queried, probed or auto-claimed; manual claims are not restricted. With "Activity probing" on, auto claim picks due, unclaimed activities from probe results; otherwise it falls back to refreshing eligibility account by account.

## CLI

```
zcode-switch.exe --cli state|list
zcode-switch.exe --cli quota [--id <account-id>]
zcode-switch.exe --cli claim-preview [--id <account-id>]
zcode-switch.exe --cli claim-current --id <id>       # active plans + local claim history
zcode-switch.exe --cli claim-raw --id <id> [--only preview|marketing|current]   # raw upstream responses
zcode-switch.exe --cli diag [--id <id>]             # print a sanitized diagnostics JSON
zcode-switch.exe --cli capture [--name <name>]
zcode-switch.exe --cli switch --id <id> [--force] [--restart|--no-restart] [--hot <bool>|--no-hot]
zcode-switch.exe --cli kill
zcode-switch.exe --cli export --id <id> --out <a.zsb>
zcode-switch.exe --cli export-all --out <all.zsb>
zcode-switch.exe --cli import --file <file.zsb>
zcode-switch.exe --cli rename|delete|update|behavior|setpath|launch
zcode-switch.exe --cli --lang en state              # English output (--lang takes a space-separated value, works anywhere in the command line; defaults to the GUI/system language)
```

CLI password (export / import): prefer the `ZSW_PASSWORD` environment variable (keeps it out of process lists and command history); `--password <password>` also works.

## FAQ

### macOS asks for Microphone / Accessibility / Screen Recording permission?

Deny all of them — nothing breaks.
The embedded pages (such as the login page) are rendered by the system WebView, which relays their requests as system permission prompts attributed to the app; neither the app itself nor its embedded pages use any of these three capabilities.

## Build

```bash
npm install
npm run tauri dev      # development (HMR)
npm run tauri build    # NSIS installer
npm run dist           # check versions match, build, then copy the installer and portable exe to release/ (Windows)
```

Windows-first (path detection / process management / tray are all Win32 semantics). Pushing a `v*` tag makes CI publish Windows (NSIS installer + portable exe), macOS (Apple silicon / Intel `.dmg`) and Linux (`.deb` / `.AppImage`) builds plus the Magpie plugin archives, each with SHA-256 checksum files; tags containing `-beta` are marked as prereleases.

Tests: `cd src-tauri && cargo test --lib`; `cargo test --test mock_upstream` (mocked upstream API, all traffic to 127.0.0.1); `node --test scripts/*.test.mjs`; `node --test magpie-plugin/test/*.test.mjs`; `npm run check:i18n` checks that zh/en string keys match.

## License

[MIT](./LICENSE)

## Acknowledgements

- Upstream project [pjpv/zcode-switch](https://github.com/pjpv/zcode-switch)
- The activity center, activity probing, z.ai login relay, diagnostic log export and macOS Liquid Glass UI were merged from the community fork [wjsqqj/zcode-switch](https://github.com/wjsqqj/zcode-switch)
- Thanks to the [linuxdo](https://linux.do/) community for the discussions, sharing and feedback
