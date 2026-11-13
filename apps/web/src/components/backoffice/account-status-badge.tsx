import {
  accountDeletionStatus,
  type BackofficeAccountDeletion,
} from "@liaoran/shared";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n";

export function AccountStatusBadge({
  deletion,
}: {
  deletion: BackofficeAccountDeletion | null;
}) {
  const { t } = useI18n();
  const status = accountDeletionStatus(deletion);
  return (
    <Badge variant={status === "active" ? "outline" : "destructive"}>
      {t(`backoffice.accountStatus.${status}`)}
    </Badge>
  );
}
