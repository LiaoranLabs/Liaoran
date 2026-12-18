import type { Locale } from "./schema.ts";

export const demoTasks = {
  markets: { label: "demo.task.marketBrief", time: "08:30" },
  meeting: { label: "demo.task.actionItems", time: "10:00" },
  weekend: { label: "demo.task.itinerary", time: "16:00" },
} as const;

export const landingPaths: Record<Locale, string> = {
  en: "/en/",
  "zh-CN": "/zh/",
};

export function landingLocale(pathname: string): Locale | undefined {
  if (pathname === "/zh" || pathname === landingPaths["zh-CN"]) return "zh-CN";
  if (pathname === "/en" || pathname === landingPaths.en) return "en";
}
