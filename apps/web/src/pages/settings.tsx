import { AppearanceCard } from "@/components/settings/appearance-card";
import { AgentsCard } from "@/components/settings/agents-card";
import { McpServersCard } from "@/components/settings/mcp-servers-card";
import { SkillsCard } from "@/components/settings/skills-card";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import { MCP_OAUTH_COMPLETE_EVENT } from "@/lib/mcp-oauth";
import { ArrowLeft, CreditCard, Settings2 } from "lucide-react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";

export default function SettingsPage() {
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const mcpOAuthStatus = searchParams.get("mcp");

  useEffect(() => {
    if (mcpOAuthStatus !== "connected" && mcpOAuthStatus !== "error") return;
    if (!window.opener || window.opener === window) return;
    window.opener.postMessage(
      { type: MCP_OAUTH_COMPLETE_EVENT, status: mcpOAuthStatus },
      window.location.origin,
    );
    window.close();
  }, [mcpOAuthStatus]);

  return (
    <div className="space-y-6 p-6">
      <div className="space-y-2">
        <Link
          to="/projects"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t("settings.backToProjects")}
        </Link>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Settings2 className="size-5" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("settings.title")}</h1>
            <p className="text-sm text-muted-foreground">{t("settings.subtitle")}</p>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-primary" />
                {t("settings.billing.title")}
              </CardTitle>
              <CardDescription>{t("settings.billing.description")}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Button variant="outline" render={<Link to="/settings/billing" />}>
            {t("settings.billing.open")}
          </Button>
        </CardContent>
      </Card>

      <AppearanceCard />
      <AgentsCard />
      <McpServersCard />
      <SkillsCard />

      <div className="flex justify-end">
        <Button variant="outline" render={<Link to="/projects" />}>
          {t("settings.backToProjects")}
        </Button>
      </div>
    </div>
  );
}
