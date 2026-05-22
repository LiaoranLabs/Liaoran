type Locale = "en" | "zh-CN";

export const AUTO_LIAORAN_COPY = {
  en: {
    badge: "Liaoran",
    a11y: "Ask Liaoran to organize this task after create",
    detailA11y: "Ask Liaoran to organize this task",
    queued: "Liaoran is organizing this task",
    failed: "Task saved, but Liaoran could not start",
    detailFailed: "Liaoran could not start",
  },
  "zh-CN": {
    badge: "了然",
    a11y: "创建后让了然帮你整理这个任务",
    detailA11y: "让了然帮你整理这个任务",
    queued: "了然正在整理这个任务",
    failed: "任务已保存，但了然未能启动",
    detailFailed: "了然未能启动",
  },
} as const satisfies Record<Locale, Record<string, string>>;

function resolveLocale(tag: string | undefined): Locale {
  return tag?.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

export function getAutoLiaoranCopy() {
  const locale = resolveLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  return AUTO_LIAORAN_COPY[locale];
}
