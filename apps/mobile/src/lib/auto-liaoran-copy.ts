import { useMemo } from "react";
import type { TranslationKey } from "../locales";
import { type TranslateFn, useI18n } from "./i18n";

const AUTO_LIAORAN_KEYS = {
  badge: "task.create.autoLiaoran.badge",
  a11y: "task.create.autoLiaoran.a11y",
  detailA11y: "task.detail.askAi.title",
  queued: "task.create.autoLiaoran.queued",
  failed: "task.create.autoLiaoran.failed",
  detailFailed: "task.detail.askAi.failed",
} as const satisfies Record<string, TranslationKey>;

export type AutoLiaoranCopy = Record<keyof typeof AUTO_LIAORAN_KEYS, string>;

export function getAutoLiaoranCopy(t: TranslateFn): AutoLiaoranCopy {
  return {
    badge: t(AUTO_LIAORAN_KEYS.badge),
    a11y: t(AUTO_LIAORAN_KEYS.a11y),
    detailA11y: t(AUTO_LIAORAN_KEYS.detailA11y),
    queued: t(AUTO_LIAORAN_KEYS.queued),
    failed: t(AUTO_LIAORAN_KEYS.failed),
    detailFailed: t(AUTO_LIAORAN_KEYS.detailFailed),
  } satisfies AutoLiaoranCopy;
}

export function useAutoLiaoranCopy() {
  const { t } = useI18n();
  return useMemo(() => getAutoLiaoranCopy(t), [t]);
}
