import { router } from "expo-router";
import { createContext, useContext } from "react";
import { safeBack } from "./navigation";
import type { SettingsPath } from "./settings-pages";

export type { SettingsPath } from "./settings-pages";

export interface SettingsLocation {
  pathname: SettingsPath;
  params?: Record<string, string>;
}

export type SettingsHref = SettingsPath | SettingsLocation;

export interface SettingsNavigation {
  push: (href: SettingsHref) => void;
  back: (fallback?: SettingsHref | "/(tabs)/settings") => void;
  setParams: (params: Record<string, string>) => void;
}

export const SettingsNavigationContext =
  createContext<SettingsNavigation | null>(null);

export interface SettingsMenuNavigation {
  settingsPath: SettingsPath | null;
  openSettings: (href: SettingsHref) => void;
}

export const SettingsMenuContext = createContext<SettingsMenuNavigation | null>(
  null,
);

export function useSettingsMenu(): SettingsMenuNavigation {
  const menu = useContext(SettingsMenuContext);
  if (!menu) throw new Error("SettingsMenu is required");
  return menu;
}

const routeNavigation: SettingsNavigation = {
  push: (href) => router.push(href),
  back: safeBack,
  setParams: (params) => router.setParams(params),
};

export function useSettingsNavigation(): SettingsNavigation {
  return useContext(SettingsNavigationContext) ?? routeNavigation;
}
