import { Badge } from "@/components/ui/badge";
import type { SandboxStatus } from "@liaoran/shared/agent/sandbox-tools";
import { sandboxStatusLabel } from "@liaoran/shared/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";

export function SandboxStatusBadge({ status }: { status?: SandboxStatus }) {
  const { locale } = useI18n();
  return (
    <Badge
      aria-live="polite"
      variant={status?.status === "running" ? "default" : "secondary"}
    >
      {sandboxStatusLabel(locale, status)}
    </Badge>
  );
}
