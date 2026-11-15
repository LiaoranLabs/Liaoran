import { useCurrentSpace } from "@/hooks/use-spaces";
import { PlugZap, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { UpgradeDialog } from "@/components/billing/upgrade-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import {
  useAddMcpServer,
  useDeleteMcpServer,
  useMcpServers,
  useRefreshMcpServer,
  type McpStateView,
} from "@/hooks/use-mcp-servers";
import { useI18n } from "@/lib/i18n";
import { isMcpOAuthCompleteMessage, openMcpOAuthPopup } from "@/lib/mcp-oauth";

type HeaderRow = { id: string; name: string; value: string };

export function McpServersCard() {
  const { canWrite } = useCurrentSpace();
  const { t } = useI18n();
  const mcp = useMcpServers();
  const add = useAddMcpServer();
  const refresh = useRefreshMcpServer();
  const del = useDeleteMcpServer();
  const billingUsage = useBillingUsage();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [headers, setHeaders] = useState<HeaderRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<string | null>(null);

  const mcpBlocked = billingUsage.data?.features.mcpAccess === false;
  const popupPollRef = useRef<number | null>(null);

  const toolCounts = useMemo(() => countToolsByServer(mcp.data), [mcp.data]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      if (!isMcpOAuthCompleteMessage(event.data)) return;
      clearPopupPoll(popupPollRef);
      void mcp.refetch();
    }

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [mcp.refetch]);

  useEffect(() => {
    return () => clearPopupPoll(popupPollRef);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    if (mcpBlocked) {
      setUpgradePrompt(t("billing.limit.featureNotInPlan"));
      return;
    }
    setError(null);
    const popup = openMcpOAuthPopup();
    try {
      const result = await add.mutateAsync({
        name: name.trim(),
        url: url.trim(),
        headers: normalizeHeaders(headers),
      });
      setName("");
      setUrl("");
      setHeaders([]);
      if (result.state === "authenticating" && result.authUrl) {
        startMcpOAuthPopup(result.authUrl, popup);
      } else {
        popup?.close();
      }
    } catch (err) {
      popup?.close();
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function startMcpOAuthPopup(authUrl: string, existingPopup?: Window | null) {
    const popup =
      existingPopup && !existingPopup.closed
        ? existingPopup
        : openMcpOAuthPopup(authUrl);
    if (!popup) {
      setError(t("settings.mcp.popupBlocked"));
      return;
    }
    popup.location.href = authUrl;
    popup.focus?.();
    watchOAuthPopup(popup);
  }

  function watchOAuthPopup(popup: Window) {
    const poll = window.setInterval(() => {
      if (!popup.closed) return;
      window.clearInterval(poll);
      if (popupPollRef.current === poll) popupPollRef.current = null;
      void mcp.refetch();
    }, 750);
    clearPopupPoll(popupPollRef);
    popupPollRef.current = poll;
  }

  function updateHeader(id: string, patch: Partial<HeaderRow>) {
    setHeaders((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  }

  function addHeaderRow() {
    setHeaders((rows) => [...rows, createHeaderRow()]);
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <PlugZap className="size-5 text-primary" />
              {t("settings.mcp")}
              <Badge variant="secondary">
                {String(mcp.data?.servers.length ?? 0)}
              </Badge>
            </CardTitle>
            <CardDescription>{t("settings.mcpDescription")}</CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => mcp.refetch()}
            disabled={mcp.isFetching}
          >
            <RefreshCw
              className={mcp.isFetching ? "size-4 animate-spin" : "size-4"}
            />
            {t("settings.mcp.refresh")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={submit}>
          <fieldset
            disabled={!canWrite}
            className="space-y-3 rounded-md border p-3"
          >
            <div className="grid gap-3 md:grid-cols-[180px_1fr_auto]">
              <div className="space-y-1.5">
                <Label htmlFor="mcp-name">{t("settings.mcp.name")}</Label>
                <Input
                  id="mcp-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="GitHub"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="mcp-url">{t("settings.mcp.url")}</Label>
                <Input
                  id="mcp-url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                />
              </div>
              <Button
                type="submit"
                className="self-end"
                disabled={!name.trim() || !url.trim() || add.isPending}
              >
                <Plus className="size-4" />
                {t("settings.mcp.add")}
              </Button>
            </div>

            {headers.length > 0 && (
              <div className="space-y-2">
                {headers.map((header) => (
                  <div
                    key={header.id}
                    className="grid gap-2 md:grid-cols-[180px_1fr_auto]"
                  >
                    <Input
                      value={header.name}
                      onChange={(e) =>
                        updateHeader(header.id, { name: e.target.value })
                      }
                      placeholder="Authorization"
                    />
                    <Input
                      value={header.value}
                      onChange={(e) =>
                        updateHeader(header.id, { value: e.target.value })
                      }
                      placeholder="Bearer ..."
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() =>
                        setHeaders((rows) =>
                          rows.filter((row) => row.id !== header.id),
                        )
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="px-0"
              onClick={addHeaderRow}
            >
              {t("settings.mcp.addHeader")}
            </Button>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </fieldset>
        </form>

        {mcp.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (mcp.data?.servers.length ?? 0) === 0 ? (
          <div className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
            {t("settings.mcp.none")}
          </div>
        ) : (
          <div className="space-y-2">
            {mcp.data?.servers.map((server) => (
              <div
                key={server.id}
                className="flex items-center gap-3 rounded-md border border-border px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{server.name}</span>
                    <Badge
                      variant={
                        server.state === "ready" ? "secondary" : "outline"
                      }
                    >
                      {server.state}
                    </Badge>
                    <Badge variant="outline">
                      {formatToolCount(toolCounts.get(server.id) ?? 0)}
                    </Badge>
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground">
                    {server.url}
                  </div>
                  {server.error && (
                    <div className="mt-1 text-xs text-destructive">
                      {server.error}
                    </div>
                  )}
                </div>
                {server.authUrl && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canWrite}
                    onClick={() => startMcpOAuthPopup(server.authUrl!)}
                  >
                    {t("settings.mcp.authorize")}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => refresh.mutate(server.id)}
                  disabled={!canWrite || refresh.isPending}
                  title={t("settings.mcp.refresh")}
                >
                  <RefreshCw className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => del.mutate(server.id)}
                  disabled={!canWrite || del.isPending}
                  title={t("settings.mcp.delete")}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
      <UpgradeDialog
        open={upgradePrompt !== null}
        onOpenChange={(o) => {
          if (!o) setUpgradePrompt(null);
        }}
        description={upgradePrompt ?? ""}
      />
    </Card>
  );
}

function countToolsByServer(state: McpStateView | undefined) {
  const counts = new Map<string, number>();
  for (const tool of state?.tools ?? []) {
    counts.set(tool.serverId, (counts.get(tool.serverId) ?? 0) + 1);
  }
  return counts;
}

function formatToolCount(count: number) {
  return `${count} ${count === 1 ? "tool" : "tools"}`;
}

function normalizeHeaders(rows: HeaderRow[]) {
  const headers: Array<{ name: string; value: string }> = [];
  for (const row of rows) {
    const name = row.name.trim();
    if (!name && !row.value) continue;
    headers.push({ name, value: row.value });
  }
  return headers;
}

function createHeaderRow(): HeaderRow {
  return { id: crypto.randomUUID(), name: "", value: "" };
}

function clearPopupPoll(popupPollRef: { current: number | null }) {
  const popupPoll = popupPollRef.current;
  if (popupPoll !== null) {
    window.clearInterval(popupPoll);
    popupPollRef.current = null;
  }
}
