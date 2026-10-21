import { Suspense, useMemo } from "react";
import { ActivityIndicator, View } from "react-native";
import type { SettingsPaneEntry } from "../hooks/use-settings-pane";
import {
  SettingsNavigationContext,
  type SettingsNavigation,
} from "../lib/settings-navigation";
import { SETTINGS_PAGES } from "../lib/settings-pages";

export function SettingsPane({
  entries,
  navigationFor,
}: {
  entries: SettingsPaneEntry[];
  navigationFor: (id: number) => SettingsNavigation;
}) {
  return (
    <>
      {entries.map((entry, index) => (
        <SettingsPaneScreen
          key={entry.id}
          entry={entry}
          active={index === entries.length - 1}
          navigationFor={navigationFor}
        />
      ))}
    </>
  );
}

function SettingsPaneScreen({
  entry,
  active,
  navigationFor,
}: {
  entry: SettingsPaneEntry;
  active: boolean;
  navigationFor: (id: number) => SettingsNavigation;
}) {
  const navigation = useMemo(
    () => navigationFor(entry.id),
    [entry.id, navigationFor],
  );
  return (
    <SettingsNavigationContext value={navigation}>
      <View className="flex-1" style={active ? undefined : { display: "none" }}>
        <Suspense
          fallback={
            <View className="flex-1 items-center justify-center bg-background">
              <ActivityIndicator />
            </View>
          }
        >
          {SETTINGS_PAGES[entry.location.pathname].render(
            entry.location.params ?? {},
          )}
        </Suspense>
      </View>
    </SettingsNavigationContext>
  );
}
