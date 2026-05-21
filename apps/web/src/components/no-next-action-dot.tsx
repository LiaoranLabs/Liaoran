import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/lib/i18n";

/**
 * Small no-next-action dot rendered next to a project name when the project
 * is "stalled" — i.e. has open tasks but none with status="next".
 * Used by both the Projects list page and the sidebar ProjectItem so
 * the visual stays in sync between surfaces.
 */
export function NoNextActionDot() {
  const { t } = useI18n();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={t("projects.attention.noNextAction")}
            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-warning-solid"
          />
        }
      />
      <TooltipContent side="right">
        {t("projects.attention.noNextAction")}
      </TooltipContent>
    </Tooltip>
  );
}
