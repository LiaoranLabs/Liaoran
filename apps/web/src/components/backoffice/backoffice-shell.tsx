import { ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useBackofficeMe } from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const REPORTS_PATH = "/backoffice/reports";

export function BackofficeShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const me = useBackofficeMe();
  const onReports = useLocation().pathname.startsWith(REPORTS_PATH);
  const nav = [
    { to: "/backoffice", label: "backoffice.nav.accounts", active: !onReports },
    { to: REPORTS_PATH, label: "backoffice.nav.reports", active: onReports },
  ] as const;

  if (!me.data.admin) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center p-6">
        <div className="max-w-md rounded-lg border bg-muted/20 p-4 text-sm text-muted-foreground">
          <ShieldAlert className="mb-3 h-5 w-5 text-destructive" />
          {t("backoffice.forbidden")}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 lg:p-4">
      <nav className="flex shrink-0 gap-1 border-b">
        {nav.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            aria-current={item.active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-1.5 text-sm",
              item.active
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(item.label)}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
