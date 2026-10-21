import { router, useGlobalSearchParams, usePathname } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type SettingsHref,
  type SettingsLocation,
  type SettingsNavigation,
} from "../lib/settings-navigation";
import {
  SETTINGS_PAGES,
  isSettingsPath,
  normalizeSettingsParams,
} from "../lib/settings-pages";

export interface SettingsPaneEntry {
  id: number;
  location: SettingsLocation;
}

export function useSettingsPane(wide: boolean) {
  const [entries, setEntries] = useState<SettingsPaneEntry[]>([]);
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const routeLocation = useMemo<SettingsLocation | null>(
    () =>
      isSettingsPath(pathname)
        ? {
            pathname,
            params: normalizeSettingsParams(pathname, params),
          }
        : null,
    [pathname, params],
  );
  const nextId = useRef(0);
  const makeEntry = useCallback(
    (href: SettingsHref): SettingsPaneEntry => ({
      id: nextId.current++,
      location: typeof href === "string" ? { pathname: href } : href,
    }),
    [],
  );
  const clear = useCallback(() => setEntries([]), []);
  const open = useCallback(
    (href: SettingsHref) => {
      if (!wide) {
        router.push(href);
        return;
      }
      const entry = makeEntry(href);
      setEntries((current) =>
        current[0]?.location.pathname === entry.location.pathname
          ? current.slice(0, 1)
          : [entry],
      );
    },
    [makeEntry, wide],
  );
  useEffect(() => {
    if (!wide || !routeLocation) return;
    setEntries([makeEntry(routeLocation)]);
    router.dismissTo("/(tabs)/settings");
  }, [makeEntry, routeLocation, wide]);
  const back = useCallback(() => {
    setEntries((current) => current.slice(0, -1));
  }, []);
  const navigationFor = useCallback(
    (id: number): SettingsNavigation => ({
      push(href) {
        const entry = makeEntry(href);
        setEntries((current) =>
          current.at(-1)?.id === id ? [...current, entry] : current,
        );
      },
      back(fallback) {
        const entry =
          fallback && fallback !== "/(tabs)/settings"
            ? makeEntry(fallback)
            : null;
        setEntries((current) => {
          if (current.at(-1)?.id !== id) return current;
          if (current.length > 1) return current.slice(0, -1);
          return entry ? [entry] : [];
        });
      },
      setParams(params) {
        setEntries((current) =>
          current.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  location: {
                    ...entry.location,
                    params: { ...entry.location.params, ...params },
                  },
                }
              : entry,
          ),
        );
      },
    }),
    [makeEntry],
  );
  const root = entries[0]?.location.pathname ?? null;
  const sectionPath = root ? SETTINGS_PAGES[root].sectionPath : null;
  return { entries, sectionPath, open, clear, back, navigationFor };
}
