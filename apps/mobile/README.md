# Mobile development

The app uses Expo SDK 58, React Native 0.88.0, and React 19.3.0.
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
