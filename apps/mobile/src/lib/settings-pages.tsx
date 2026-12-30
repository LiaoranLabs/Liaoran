import { lazy, type ReactNode } from "react";

const Files = lazy(() => import("../screens/workspace"));
const File = lazy(() => import("../screens/workspace-file"));
const Projects = lazy(() => import("../screens/projects"));
const Apps = lazy(() => import("../screens/settings/apps"));
const Skills = lazy(() => import("../screens/settings/skills"));
const Sandbox = lazy(() => import("../screens/settings/sandbox"));
const Billing = lazy(() => import("../screens/settings/billing"));
const BillingUsage = lazy(() => import("../screens/settings/billing-usage"));
const Theme = lazy(() => import("../screens/settings/theme"));
const Language = lazy(() => import("../screens/settings/language"));
const Organizations = lazy(() => import("../screens/settings/organizations"));
const DeleteAccount = lazy(() => import("../screens/settings/delete-account"));

interface SettingsPageDefinition {
  sectionPath: string;
  parameters: readonly string[];
  render: (params: Record<string, string>) => ReactNode;
}

export const SETTINGS_PAGES = {
  "/settings/organizations": {
    sectionPath: "/settings/organizations",
    parameters: [],
    render: () => <Organizations />,
  },
  "/settings/delete-account": {
    sectionPath: "/settings/delete-account",
    parameters: [],
    render: () => <DeleteAccount />,
  },
  "/workspace": {
    sectionPath: "/workspace",
    parameters: ["dir"],
    render: (params) => <Files dir={params.dir ?? "/"} />,
  },
  "/workspace/file": {
    sectionPath: "/workspace",
    parameters: ["path"],
    render: (params) => <File path={params.path ?? ""} />,
  },
  "/manage-projects": {
    sectionPath: "/manage-projects",
    parameters: [],
    render: () => <Projects />,
  },
  "/settings/apps": {
    sectionPath: "/settings/apps",
    parameters: [],
    render: () => <Apps />,
  },
  "/settings/skills": {
    sectionPath: "/settings/skills",
    parameters: [],
    render: () => <Skills />,
  },
  "/settings/sandbox": {
    sectionPath: "/settings/sandbox",
    parameters: [],
    render: () => <Sandbox />,
  },
  "/settings/billing": {
    sectionPath: "/settings/billing",
    parameters: [],
    render: () => <Billing />,
  },
  "/settings/billing/usage": {
    sectionPath: "/settings/billing",
    parameters: [],
    render: () => <BillingUsage />,
  },
  "/settings/theme": {
    sectionPath: "/settings/theme",
    parameters: [],
    render: () => <Theme />,
  },
  "/settings/language": {
    sectionPath: "/settings/language",
    parameters: [],
    render: () => <Language />,
  },
} as const satisfies Record<string, SettingsPageDefinition>;

export type SettingsPath = keyof typeof SETTINGS_PAGES;

export function isSettingsPath(path: string): path is SettingsPath {
  return Object.hasOwn(SETTINGS_PAGES, path);
}

export function normalizeSettingsParams(
  path: SettingsPath,
  params: Record<string, unknown>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of SETTINGS_PAGES[path].parameters) {
    const value = params[name];
    if (typeof value === "string" && value) result[name] = value;
  }
  return result;
}
