import type { ReactNode } from "react";
import { View } from "react-native";
import { useI18n } from "../lib/i18n";
import { usePullToFilter } from "../lib/use-pull-to-filter";
import { PullToFilterHint } from "./pull-to-filter-hint";

type PullToFilterState = ReturnType<typeof usePullToFilter>;

interface PullToFilterSurfaceProps {
  children: (state: {
    listProps: PullToFilterState["listProps"];
  }) => ReactNode;
  onRevealSearch: () => void;
  onRefresh?: () => void | Promise<void>;
}

export function PullToFilterSurface({
  children,
  onRevealSearch,
  onRefresh,
}: PullToFilterSurfaceProps) {
  const { t } = useI18n();
  const { hintVisible, listProps } = usePullToFilter({
    onRefresh,
    onRevealSearch,
  });

  return (
    <View className="flex-1">
      <PullToFilterHint
        visible={hintVisible}
        label={t("mobile.filters.pullSearchHint")}
      />
      {children({ listProps })}
    </View>
  );
}
