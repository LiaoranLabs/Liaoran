# Mobile development

The app uses Expo SDK 57, React Native 0.86.3, and React 19.2.3.
Install dependencies from the repository root with `pnpm install`.

## Rebuild after upgrading the SDK

An SDK 54 development client cannot run this version. Install a new native build;
restarting Metro or publishing an OTA update is not enough.

The `ios/` and `android/` folders are generated and ignored by Git. **Back up any
local native changes before prebuilding:** SDK 57 clears and regenerates these
folders by default. After backing up, run from the repository root:

```sh
pnpm --filter @liaoran/mobile exec expo prebuild --platform ios
pnpm --filter @liaoran/mobile ios
```

For Android, use `--platform android` and the `android` script instead.
Local iOS builds require Xcode 26.4 or newer, and the minimum supported iOS version
is 16.4. See the [SDK 56 requirements](https://expo.dev/changelog/sdk-56) and
[SDK 57 upgrade notes](https://expo.dev/changelog/sdk-57).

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
The `expo-build-properties` plugin enables `ios.enableSceneSupport` in
`app.config.js`. This requires Expo 57.0.23 or newer and generates both the
`UIApplicationSceneManifest` and the AppDelegate changes needed to start React
Native through Expo's scene delegate. See the
[Expo SDK 57 migration guide](https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md#staying-on-sdk-57-with-xcode-27).

Rebuild the native app after changing this setting. In the generated
`ios/Liaoran/Info.plist`, `UISceneDelegateClassName` should be
`EXExpoAppSceneDelegate`; `AppDelegate.swift` should conform to
`ExpoReactNativeFactoryProvider` and leave window creation to the scene delegate.
Verify cold launch, background/foreground transitions, and deep links on a
physical device running iOS 27.

## Dependency checks

The workspace enforces a three-day minimum release age. Online `expo install
--check` and `expo-doctor` may recommend newer patches before pnpm permits their
installation. Keep Expo packages aligned with the installed SDK 57 patch using
`expo install --check`.

Expo Doctor also reports physical duplicate Expo/React packages in this pnpm
monorepo. SDK 57 enables autolinking module resolution for monorepos by default;
keep Expo's automatic Metro configuration. These warnings still warrant checking
when dependencies change; successful JavaScript exports do not verify a native
build or device runtime.
