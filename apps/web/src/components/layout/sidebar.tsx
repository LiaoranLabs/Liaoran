import { Link, useLocation } from "react-router";
import { ArrowRight, Clock, FileText, Folder, Inbox, ListTodo, Settings, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function Sidebar() {
  const { pathname } = useLocation();
  const { t } = useI18n();

  const items: NavItem[] = [
    { to: "/inbox", label: t("sidebar.inbox"), icon: Inbox },
    { to: "/next", label: t("sidebar.next"), icon: ArrowRight },
    { to: "/waiting", label: t("sidebar.waiting"), icon: Clock },
    { to: "/someday", label: t("sidebar.someday"), icon: Sparkles },
    { to: "/reference", label: t("sidebar.reference"), icon: FileText },
    { to: "/projects", label: t("sidebar.projects"), icon: Folder },
  ];

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-border bg-background">
      <div className="flex items-center gap-2 px-4 py-3">
        <ListTodo className="h-5 w-5 text-primary" />
        <span className="font-semibold">Liaoran</span>
      </div>
      <nav className="flex-1 px-2 py-2">
        {items.map((item) => {
          const Icon = item.icon;
          const active = pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                "mb-1 flex items-center gap-2 rounded-md px-3 py-2 text-sm",
                active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50",
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-border p-2">
        <Link
          to="/settings"
          className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent/50"
        >
          <Settings className="h-4 w-4" />
          {t("sidebar.settings")}
        </Link>
      </div>
    </aside>
  );
}
