# Mobile development

The app uses Expo SDK 58, React Native 0.88.1, and React 19.3.0.
Use Node.js 22.13+, 24.3+, or 26+. Follow the repository working rules when
refreshing local dependencies; do not run `pnpm install` in this workspace.

## Rebuild after upgrading the SDK

An SDK 57 development client cannot run this version. Install a new native build;
restarting Metro or publishing an OTA update is not enough.

The `ios/` and `android/` folders are generated and ignored by Git. **Back up any
local native changes before prebuilding:** Expo clears and regenerates these
folders by default. After backing up, run from the repository root:

```sh
pnpm --filter @liaoran/mobile exec expo prebuild --platform ios --no-install
pnpm --filter @liaoran/mobile ios
```

For Android, use `--platform android` and the `android` script instead.
Local iOS builds require Xcode 26.4 or newer, and the minimum supported iOS version
is 16.4. Use Xcode 27 to build for iOS 27 and iPhone Duo. See the
[SDK 58 upgrade notes](https://expo.dev/changelog/sdk-58).

Once the new development client is installed, start Metro with a fresh cache:

```sh
pnpm --filter @liaoran/mobile start --clear
```

OTA updates use the `fingerprint` runtime policy so changes to native dependencies
produce a different runtime instead of sending incompatible code to older builds.

## iOS native module linking

The `expo.autolinking.ios.buildFromSource` setting in `package.json` builds iOS
autolinked modules from source. Build 93's precompiled Expo modules required
`React.framework` and `ReactNativeDependencies.framework`, but neither was
embedded in the IPA. Apple reported ITMS-90863; these missing runtime dependencies
can also prevent the app from launching on an iPhone.

Keep this setting for both local and EAS builds until the precompiled framework
combination is verified. It increases native compilation time. See
[Expo's source-build configuration](https://docs.expo.dev/guides/prebuilt-expo-modules/#disabling-specific-modules-via-expo-autolinking).
After changing it, rebuild and upload a new IPA, then verify launch on a physical
device through TestFlight. An OTA update cannot repair missing native libraries.

## iOS 27 scene lifecycle

Apps built with Xcode 27 must adopt the UIKit scene lifecycle to launch on iOS 27.
SDK 58 generates the scene lifecycle automatically, including SceneDelegate.swift
and `UIApplicationSceneManifest`. The SDK 57 `ios.enableSceneSupport` workaround
is no longer needed. See the
[Expo scene lifecycle migration guide](https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md).

Rebuild the native app after upgrading. The generated Info.plist must declare
the scene delegate, which creates the window and starts React Native.
Verify cold launch, background/foreground transitions, and deep links on a
physical device running iOS 27.

## Dependency checks

The workspace enforces a three-day minimum release age. Online `expo install
--check` and `expo-doctor` may recommend newer patches before pnpm permits their
installation. Keep Expo packages aligned with the installed SDK 58 patch using
`expo install --check`.

Expo Doctor also reports physical duplicate Expo/React packages in this pnpm
monorepo. Expo enables autolinking module resolution for monorepos by default;
keep Expo's automatic Metro configuration. These warnings still warrant checking
when dependencies change; successful JavaScript exports do not verify a native
build or device runtime.

The shared reorder-list export uses the library's legacy gesture builder type
for compatibility with Gesture Handler 3.

## Google Analytics 4

Link the Firebase project to the GA4 property used by both websites for a
single set of reports. Each build only collects data when its configuration
is present.

| Build | Configuration |
| --- | --- |
| Mobile web | Set `EXPO_PUBLIC_GA_MEASUREMENT_ID` to the web stream's `G-…` ID before exporting. The desktop site uses `VITE_GA_MEASUREMENT_ID` in `apps/web`. |
| Android | Put `google-services.json` next to `app.config.js` or set the file variable `GOOGLE_SERVICES_JSON`. |
| iOS | Put `GoogleService-Info.plist` next to `app.config.js` or set the file variable `GOOGLE_SERVICES_PLIST`. |

Register each native app with its own Firebase app stream for `com.liaoran.app`.
The EAS `production` and `production-apk` profiles set
`FIREBASE_ANALYTICS_ENABLED=true`. For builds outside EAS, set this variable
before prebuilding and compiling the release. Rebuild after changing Firebase
settings. An OTA update cannot add the SDK.

Git ignores the two client files. The [EAS archive rules](../../.easignore)
include them when building from this checkout. For builds from a clean clone,
use EAS file variables. These override the local files, so check any existing
values before switching Firebase projects. Keep service account keys out of
the build archive. For Android push notifications, verify that the
[Expo FCM V1 credentials](https://docs.expo.dev/push-notifications/fcm-credentials/)
match the project in `google-services.json`.

Disable Enhanced Measurement on the GA4 web stream before enabling either site.
The apps report `page_view` or `screen_view` on navigation using fixed page names
and route templates. Automatic history tracking could duplicate those visits
and send raw URLs. GA4 derives sessions and active users from its SDK events.
Development builds and localhost browser sessions skip collection.

Verify a configured release on a non-local host or device in GA4 Realtime.
Open Inbox, then a task, then return to Inbox. Expect three visits with the
middle one named `Task details`. The web location ends in `/tasks/:id`.
Query strings, task titles and IDs should be absent from the page fields.

## Store release privacy and billing

Apply the cloud migration chain through `0011_organizations`, then complete the
updated Worker/Web rollout before releasing these clients. This includes
`0010_privacy_and_account_deletion`. The public store URLs are `https://liaoran.com/legal/privacy`,
`https://liaoran.com/legal/terms`, and
`https://liaoran.com/legal/delete-account`. Append `?locale=zh-CN` for Chinese.
They are served by the cloud Worker and remain accessible without installing
the app. The operator is Rillwell Technology Pte. Ltd.; support uses
`hello@liaoran.com`, and the disclosed AI provider is Cloudflare.

Registration and sign-in present the Terms of Service, Privacy Policy and AI
processing disclosure together. Users explicitly confirm once on that screen;
successful authentication records the agreement version and acceptance time in
`user_preferences` under `account:agreement`. There is no separate AI permission
screen or AI switch. OAuth carries the version through the provider state;
refreshing a session does not record acceptance. Gateway and credential changes
do not require a new agreement. Material changes to AI recipients or data
handling require updating `PRIVACY_POLICY_VERSION` and the published policy.
`LEGAL_CONFIG_JSON` configures `operator`, `supportEmail` and `aiProviders`.

Account deletion disables access and push registrations immediately, then
cleans up task data, agent runs, workspaces and sandbox backups after the grace
period. Active Stripe subscriptions are cancelled without deleting Stripe or
RevenueCat customer profiles. Final cleanup uses an explicit content-table list. It retains
recharge orders, credit balances, usage and cost records,
subscriptions, entitlements and agreement acceptance evidence.
The original user ID remains as an inaccessible account record with its name,
sign-in email, avatar, DO locator and login bindings cleared. Deletion lifecycle
fields on the `user` record retain the registered email and deletion status,
regardless of payment history. The retained email is separate from the released
sign-in email.
The original sign-in email can be registered again.
The scheduled Worker retries failed cleanup and notification
delivery. Configure production email delivery and Apple's signing credentials
(`APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`) so native Apple users can
reauthorize and revoke their grant during deletion. Store subscriptions still
need to be cancelled in the original store.

Authorized backoffice administrators can review open AI reports with
`GET /api/account/reports`, mark a report reviewed with
`POST /api/account/reports/:id/review`, and inspect deletion processing with
`GET /api/account/deletions`. Reports contain user content and must be handled
through authenticated administrative access.

Configure the four subscription packages in RevenueCat's current offering and
the corresponding products in both stores. Native prices and renewal periods
come from store products, and Restore purchases is available on the free plan.
Use TestFlight and Google Play internal testing to validate actual purchases,
restoration, Apple authorization revocation, and native data cleanup before
submitting the release. Local JavaScript exports and type checks do not verify
store credentials, native binaries, or store-side product configuration.

## Production release

The public release version is `1.1.0`, defined in the repository root
`package.json`. Web and the Expo app config read that version. Production EAS
builds increment `ios.buildNumber` and `android.versionCode` remotely; do not
reset those values for a new release.

Use a release shell with the intended production `DATABASE_URL` and Cloudflare
credentials. From the repository root, inspect and apply migrations before
deploying the Worker/Web:

```sh
pnpm --dir apps/cloud db:migrate --status
pnpm --dir apps/cloud db:migrate
pnpm --dir apps/cloud run deploy
```

This deploy reuses the active Sandbox image. Use
`pnpm --dir apps/cloud run deploy:full` when provisioning a new Worker or
releasing changes to the Sandbox image or Container configuration. Complete the
Worker rollout before publishing the RNW frontend.

```sh
pnpm --dir apps/mobile run deploy:rnw
```

This RNW command clears Metro's export cache and writes the required isolation
headers, SPA redirects and browser app assets. Keep `--clear` when exporting
manually so the embedded Expo manifest uses the release version.

From `apps/mobile`, build the signed native releases:

```sh
npx eas-cli@latest build --profile production --platform all
```

The production profile targets `https://liaoran.com`, produces a store iOS build
and an Android App Bundle, and keeps the iOS source-build configuration. Validate
the resulting builds in TestFlight and Google Play internal testing, including
team invitations and switching, offline edits, attachments, purchases and
restoration, before selecting the builds for public release. Submission uploads
binaries; store metadata, screenshots, review and production rollout remain in
the respective store consoles. See [Expo Build](https://docs.expo.dev/build/setup/)
and [Expo Submit](https://docs.expo.dev/deploy/submit-to-app-stores).

RNW can still fall back to an in-memory replica when browser persistence fails;
unsynchronized edits in that replica can be lost on refresh. This accepted
limitation remains unchanged for `1.1.0`.
