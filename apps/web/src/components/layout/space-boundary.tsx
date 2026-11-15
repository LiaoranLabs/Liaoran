import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useSpaces } from "@/hooks/use-spaces";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import { resolveSpaceCapabilities } from "@/lib/space-capabilities";
import {
  isSpaceTransitioning,
  pageSpaceId,
  subscribeSpaceTransition,
} from "@/lib/space-session";
import { switchOfflineSpace } from "@/offline/runtime";
import { Button } from "@/components/ui/button";

export function SpaceBoundary({ children }: { children: ReactNode }) {
  const transitioning = useSyncExternalStore(
    subscribeSpaceTransition,
    isSpaceTransitioning,
  );
  const query = useSpaces(true);
  const { user } = useProtectedSession();
  const { space } = resolveSpaceCapabilities(
    user,
    pageSpaceId,
    query.data?.spaces,
  );
  const { t } = useI18n();
  const accessRemoved = Boolean(pageSpaceId && query.data && !space);

  useEffect(() => {
    if (!accessRemoved || transitioning) return;
    void switchOfflineSpace(user.id, user.id, true).catch(() => undefined);
  }, [accessRemoved, query.data, transitioning, user.id]);

  if (transitioning)
    return (
      <div className="flex h-screen items-center justify-center" role="status">
        {t("spaces.switching")}
      </div>
    );
  if (accessRemoved) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <p>{t("spaces.accessRemoved")}</p>
        <Button onClick={() => void switchOfflineSpace(user.id, user.id, true)}>
          {t("spaces.returnPersonal")}
        </Button>
      </div>
    );
  }
  return children;
}
