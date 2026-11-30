# The kiriya.love iPhone app

A real app on her Home Screen, named **kiriya.love**, with "kiriya" in the site's cursive on lilac.
It shows the live site in its own window, never in Safari. Updates to the site appear in the app
without a rebuild. Native pieces:

- **Face ID.** The passphrase opens the app once. After that, Face ID opens it on launch and after
  five minutes away. The sign-in key lives in the iPhone Keychain, and the Keychain itself requires
  a face match before it hands the key over. Changing her passphrase, tapping "Lock" in Settings,
  or using **Forget this phone** in admin retires the key.
- **Notifications through Apple (APNs).** Every notification the site already sends goes to the
  app as well: little notes, the note jar's morning push, daily surprises and test pushes. Tapping
  one opens the page it's about.
- **Offline page.** With no signal, a lilac "your little world needs a bit of signal" page shows
  instead of an error.

Code map:

| What | Where |
| --- | --- |
| Capacitor config: app id, name, live URL | `capacitor.config.json` |
| iOS project: icon, Face ID text, push entitlement, token hand-off | `ios/App/` |
| Face ID lock screen and notification taps (loaded only inside the app) | `src/shared/NativeApp.jsx` |
| Native helpers | `src/lib/native.js` |
| Server: device sign-in, push tokens, forget | `server/routes/app.js`, `server/lib/appDevices.js` |
| Server: Apple push | `server/push/apns.js` (fanned out from `sendToSubscribers`) |
| Icon and launch image | `scripts/make-app-icon.mjs` |
| Mac build script | `ios/build.sh` |
| Install page | `public/install/` → https://kiriya.love/install/ |

Libraries: Capacitor 8 (MIT), `@capgo/capacitor-native-biometric` (MPL-2.0), `@parse/node-apn`
(MIT), `fontkit` (MIT, icon rendering only), and the Parisienne font (SIL OFL).

## How she gets it: Ad Hoc (chosen 2026-11-28)

Josh chose Ad Hoc over TestFlight (2026-11-28): she's far away, and it needs no Apple ID, no emails,
no TestFlight app and no App Store Connect app record. The app is signed for the iPhones registered
in the Apple Developer account, so her phone's device ID (UDID) comes first.
https://kiriya.love/install/ walks her through it:

1. **Send my phone's ID.** She opens the page in Safari and installs
   `public/install/send-phone-id.mobileconfig` in Settings. It is Apple's "Profile Service": iOS
   posts the ID once to `/api/install/device` (server/routes/install.js) and nothing stays
   installed. The ID is kept in `kv` (`install_devices`, the last 12) and only admin can read it
   (`GET /api/admin/install/devices`). Josh's phone gets "A phone sent its ID for the app ♡", and her
   page shows "Got it ♡". The served copy is signed with Josh's Apple Development certificate, so
   Settings shows it as Verified. The readable source is `ios/install/send-phone-id.mobileconfig`;
   after editing it, re-sign with `ios/install/sign-profile.sh` (macOS asks for the login password).
2. **Register it with Apple.** `node ios/install/register-phone.mjs <udid> "Kiriya's iPhone"`
   (the ID comes from `GET /api/admin/install/devices`). It uses the App Store Connect API key, and
   says so if the phone is already registered. (Without the key: developer.apple.com →
   Certificates, IDs & Profiles → Devices → "+".)
3. **Sign:** `ios/build.sh adhoc-resign` (about a minute) signs the last archive again, so it holds
   every registered device, with the same build number. `ios/build.sh adhoc` (about 15 minutes) makes
   a new build with the next number, for native changes. Automatic signing makes Ad Hoc profiles for
   the app and its three extensions. The script prints each one's build, device count and expiry,
   then puts `kiriya.ipa`, `manifest.plist`, the icon and `build.json` in `public/install/app/`.
   **Deploy the site** so the install link serves them.
   - **Signing key** (Josh, 2026-11-28: Xcode kept dropping its Apple sign-in): an App Store Connect
     API key with Admin access (Users and Access → Integrations → App Store Connect API → Team Keys).
     The `.p8` file lives in `~/.appstoreconnect/private_keys/` (folder mode 700). `.env.local` holds
     only `ASC_KEY_ID` and `ASC_ISSUER_ID`. Both ios/build.sh and register-phone.mjs read them, and
     without them they fall back to the Apple ID signed in to Xcode.
4. **She installs it.** She taps **Install kiriya.love** (an `itms-services://` link to
   `/install/app/manifest.plist`). The first time she opens it, iOS asks for **Developer Mode**
   (Settings → Privacy & Security → Developer Mode → on → Restart → Turn On). After that come the
   passphrase, notifications and widgets, the same as before.

- **Notifications.** Ad Hoc builds use APNs production, which server/push/apns.js already sends to.
- **Updates.** Site deploys still arrive over the air, **once the iMac has signed them** (see
  "Signed updates" below: after each deploy, run `node scripts/sign-app-bundle.mjs`). A native
  change (widgets, notification buttons or sounds, the icon, a new permission) needs
  `ios/build.sh adhoc` and a deploy. Each Ad Hoc build gets the next build number
  (`public/install/app/build.json`, which goes into `/app-bundle/latest.json` as `appBuild`). An
  app with an older one shows "a new version of kiriya.love is ready ♡ · install · later" above the
  tab bar (`NewBuildNote` in src/shared/NativeApp.jsx). **install** opens iOS's own Install
  prompt, and her data stays. The same note shows when `mobile/app-native.json` `minBuild` is above
  her build. Both numbers count only from a signed manifest.
- **Expiry.** Ad Hoc profiles last a year (the script prints the date), so rebuild before then.
  Keep the Apple Developer membership renewed.

### Signed updates (2026-11-30)

The app takes an over-the-air update only if `/app-bundle/latest.json` is signed with a key that
lives only on this iMac. A hijacked Vercel, GitHub or kiriya.love server can then hold an update
back, but it can't change the app's code (the chat's end-to-end encryption depends on that; see
CHAT-CRYPTO.md, "Threat model"). A missing or wrong signature just means the update waits: the app
keeps running the version it has.

**After every deploy** (once Vercel shows the deploy as Ready), on the iMac in `~/kiriya`:

```sh
PATH=~/.cache/rora-audit-toolchain/node-v22.23.3-darwin-x64/bin:$PATH \
  node scripts/sign-app-bundle.mjs
```

It takes about two minutes and prints each step. Exit 0 means signed and published; exit 2 means
Vercel hasn't finished (run it again in a minute); exit 1 means it refused, and it says why. Add
`--dry-run` to check and sign without sending anything, and `--check-served` to also download every
file kiriya.love serves and check its bytes.

How it works:

1. **One version per commit.** `vite.config.js` makes the version from the built commit's committer
   time (`1.YYYYMMDD.HHMMSS` UTC, `git show -s --format=%ct`; on Vercel the commit is
   `VERCEL_GIT_COMMIT_SHA` in its git clone). Building the same commit anywhere gives the same
   version, so the same files. Without git it falls back to the build time and warns.
2. **The iMac rebuilds the deploy.** The script takes the commit from this checkout (`main` by
   default, `--commit <rev>` otherwise), never from the server. It reads the live latest.json, then
   builds that commit from a clean `git archive` with `npm ci --ignore-scripts` and the same
   `npm run build` Vercel runs. The build runs in a clean environment (this Node, the version, and
   the public inputs in `mobile/app-build-env.json`: today only `VITE_VAPID_PUBLIC_KEY`) inside a
   macOS sandbox that can't read `~/.kiriya-signing`. Builds are kept in
   `~/.cache/kiriya-signing/builds/` (last three).
3. **Identical or nothing.** It signs only if the version, `minBuild`, `appBuild`, and every file's
   name and SHA-256 match what kiriya.love serves. Otherwise it lists the differences.
4. **The signature.** ECDSA P-256 / SHA-256 (WebCrypto, which the iPhone's WebKit has) over
   `canonicalBundle()` in `shared/appBundleSignature.js`: the version, minBuild, appBuild, and every
   file name and SHA-256, sorted. The key is `~/.kiriya-signing/app-bundle-key.pem` (folder 700, file
   600, made with `--init-key`, never printed or committed). Its public half is `APP_BUNDLE_KEYS` in
   the same file, so it ships inside the app.
5. **Publishing.** `PUT /api/app-bundle/signature` (`x-kw: 1`, no login since 2026-11-30: a record is kept only if its signature verifies with the app's key, so only the iMac can make one that's accepted) stores the signature in
   `kv` (`app_bundle_signatures`, last 20 versions) after checking that it verifies. The app reads it
   from the public `GET /api/app-bundle/signature?version=…`. The server can only withhold it.
6. **The app** (`src/lib/appUpdates.js`) fetches latest.json and the signature, checks it with the
   built-in public key **before** looking at anything else in the manifest, and only then downloads.
   The manifest's names and hashes are what was signed. Capgo's updater checks every downloaded file
   against that SHA-256 natively (CryptoKit SHA-256 in `downloadManifestFileOnce`, before the file is
   used), so the files applied are exactly the signed ones. The app reuses a downloaded bundle only if
   it downloaded and verified that bundle itself (by bundle id, remembered in localStorage), never
   because of its version name.

Rollout notes:

- **The first deploy with this code** reaches phones the old, unsigned way (their running code
  doesn't check yet). Sign it anyway. From then on every deploy needs a signature.
- **Native builds up to 3 don't check.** Their built-in copy of the site predates this, so after a
  reinstall of one of them, the phone takes unsigned updates until it has updated once. Make the next
  native build (`ios/build.sh adhoc`) from a commit that has this code.
- **Versions follow commit time.** A deploy of a commit older than what phones run (redeploying an
  old commit) isn't newer, so phones ignore it. To go back, make a new commit (a revert).

Reproducibility, checked 2026-11-30 with Node 22.23.3 on the iMac against Vercel's Linux build:
for both live commits that day (25ecf55 and 3cb4cd2), building the same commit with the live
version and the live `VITE_VAPID_PUBLIC_KEY` gave all 788 files byte for byte identical. Nothing
else differed: no absolute paths, no rolldown or Node differences, no other env values.

If it ever refuses:

- **"kiriya.love serves X, but this commit's version is Y"**: Vercel built without git and used its
  build time. If the commit is right, `--trust-live-version` signs the live version, but only if it
  lies between the commit's time and now (so a hijacked server can't push the version far ahead).
- **Files differ**: something other than this commit's code went into Vercel's build. Usual causes:
  a Vercel env value changed (`VITE_VAPID_PUBLIC_KEY`: update `mobile/app-build-env.json` in a
  commit), a dependency resolved differently (check `package-lock.json` is committed), or you're
  signing the wrong commit (`--commit`). If you can't explain the difference, don't sign: phones
  keep their version and nothing breaks.
- **Urgent fix and signing is stuck**: a native build (`ios/build.sh adhoc` and the install page)
  carries its own copy of the site, signed by Apple's profile, and the updater starts from it again.
- **A new key**: add it to `APP_BUNDLE_KEYS`, deploy and sign that deploy with the old key, then
  switch keys. Losing the key means phones only get new code through a native build.

Open items:

- **The native bridge accepts calls from iframes** (Capacitor iOS `WebViewDelegationHandler` doesn't
  check `message.frameInfo`). The YouTube player the app embeds comes from
  `kiriya.love/api/embed/youtube`, so a hijacked server could call native plugins from there. It
  can't make the updater switch to its files (it never learns a bundle id, and the app only switches
  to bundles it verified), but it could drive other plugins. Fix at the next native build: drop
  `WKScriptMessage`s whose `frameInfo.isMainFrame` is false (a `CAPBridgeViewController` subclass in
  `MainViewController.swift`).
- **Sticker markup** from the API was drawn as raw SVG (`src/world/play/Stickers.jsx`); markup now
  only comes from the games' own sticker files in the bundle.
- The website (browsers) isn't pinned; only the app is.

### Gift day, in order (prepared 2026-11-28; only on Josh's signal)

1. **Open the website and her notifications.** Set `WEBSITE_CLOSED = false` in
   shared/siteClosed.js, run the build and tests, commit and deploy. This is the only switch: browsers
   get the real site again, `sendToSubscribers` stops holding her notifications, and the jobs stop
   skipping her scheduled ones. What was sent while closed was saved silently, not queued, so
   nothing floods her phone. (Rehearsed 2026-11-28: build and full test suite pass with it set to
   false.)
2. **Test mode off:** `POST /api/admin/app-test/mode {"on": false}` (admin token, `x-kw: 1`).
   Then check `GET /api/admin/app-test` says `mode.on: false`.
3. **Josh sends her https://kiriya.love/install.** She taps **Send my phone's ID**, and Josh's phone
   says "A phone sent its ID for the app ♡". Her ID is the newest entry in
   `GET /api/admin/install/devices` that isn't Josh's (00008030-000C4D5C346B402E).
4. `node ios/install/register-phone.mjs <her udid> "Kiriya's iPhone"`, then
   `ios/build.sh adhoc-resign`. Check the printout says 2 devices, then commit and deploy
   `public/install/app/`. It keeps the same build number, so Josh's phone shows no update note.
5. **She installs it:** **Install kiriya.love**, then Developer Mode (Settings → Privacy & Security
   → Developer Mode → Restart → Turn On), her passphrase, **Allow** notifications, the widgets. The
   page also tells her to delete the old Safari icon if she has one.
   - Her old Home Screen web app had a web push subscription (last used 2026-11-27). Once her app
     has a token, `webTargets` (server/push/webpush.js) keeps that iPhone web copy quiet, so
     nothing arrives twice.
6. **Developer Mode stays on.** An Ad Hoc app won't open while it's off (the install page says
   "Keep it on"). Turning it back on brings everything back as it was.

## The earlier plan: TestFlight (chosen 2026-11-24, replaced by Ad Hoc 2026-11-28)

She installs **TestFlight**, Apple's own free app for private apps, from the App Store, then
accepts your invitation to **kiriya.love** inside it. There is no App Store listing and no
Developer Mode. https://kiriya.love/install/ walks her through it.

- **Updates.** Most updates are just a site deploy and appear in the app right away. A new upload
  is only needed when native parts change (the icon, plugins, Info.plist). With **Automatic
  Updates** on in TestFlight, a new build reaches her phone by itself.
- **The 90-day rule.** Every TestFlight build stops opening 90 days after upload. Run
  `ios/build.sh testflight` about every 80 days. The script prints the next due date, so put it in
  your calendar.

### Rollout order (owner, 2026-11-24)

1. Josh tests on **his own iPhone** first, as an internal tester. A build is testable as soon as
   Apple finishes processing it (about 10–30 minutes); internal testing has no Apple approval step.
2. Once everything is fully tested, Josh invites Kiriya and tells her, and she starts using it. If
   she is invited as an *external* tester, Apple's Beta App Review must approve that build first.

### One-time setup (Josh, on the Mac)

1. **Apple push key.** Go to developer.apple.com → Certificates, IDs & Profiles → Keys → "+".
   Tick **Apple Push Notifications service (APNs)**, then download the `.p8` file; it can only be
   downloaded once. In Vercel → Project → Settings → Environment Variables, add these as
   *Sensitive*:
   - `APNS_KEY`: the `.p8` file's contents
   - `APNS_KEY_ID`: the key's ID
   - `APNS_TEAM_ID`: `9W8CN9V8NR` (already the default)
   - `APNS_BUNDLE_ID`: `love.kiriya.app` (already the default)
2. **The app record.** In App Store Connect → Apps → "+" → New App, choose iOS and bundle ID
   `love.kiriya.app`. Xcode registers that bundle ID the first time it signs, so if it isn't in the
   list yet, run step 3 once and come back. App Store Connect names must be unique across the whole
   store, so if "kiriya.love" is taken, use something like "kiriya.love ✦ private". The name under
   the icon on her phone stays **kiriya.love** either way.
3. **Upload.** Sign in to Xcode with your Apple ID (Xcode → Settings → Accounts), then run
   `ios/build.sh testflight` from the repo. Apple processes the build in about 10–30 minutes.
4. **Invite her.** In App Store Connect → the app → TestFlight, choose one of two ways:
   - **Internal tester (recommended for privacy of her world).**
     - Add her in Users and Access with the **Marketing** role. Internal testers must have Admin,
       App Manager, Developer or Marketing.
     - If App Store Connect offers it for that role, limit her to the kiriya.love app only.
     - She accepts the team invite with her Apple ID. Then add her as an internal tester.
     - **No Apple review**, and builds are available as soon as they finish processing. The cost is
       that she joins your developer team as a limited user.
   - **External tester.**
     - Invite her by email; she never joins your team.
     - The first build of each version goes through **Beta App Review**. Apple will ask how
       reviewers can sign in, which means giving Apple's review team a way past the passphrase into
       her private world.
5. **Deploy the site** with phases 1–3, so Face ID sign-in and native push exist on the server.
   Then send her https://kiriya.love/install/.

TestFlight builds use Apple's production push service, which is what the server uses by default.

### Your own phone

Accept your own internal-tester invite the same way. Alternatively, plug your iPhone in and run
`ios/build.sh run <udid>` for a debug build; that kind of build needs Developer Mode on your phone
only. When you open the app with the admin passphrase, your phone becomes a test device, the same
as on the website.
