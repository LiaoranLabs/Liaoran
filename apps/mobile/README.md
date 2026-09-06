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

## Dependency checks

The workspace enforces a three-day minimum release age. Online `expo install
--check` and `expo-doctor` may recommend newer patches before pnpm permits their
installation. The lockfile uses SDK 57.0.19 and its bundled dependency versions.

Expo Doctor also reports physical duplicate Expo/React packages in this pnpm
monorepo. SDK 57 enables autolinking module resolution for monorepos by default;
keep Expo's automatic Metro configuration. These warnings still warrant checking
when dependencies change; successful JavaScript exports do not verify a native
build or device runtime.
