import type { Task } from "@liaoran/shared";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ExternalLink, FileText, Loader2 } from "lucide-react-native";
import { useMemo } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { CLOUD_URL } from "../lib/env";
import { useUploadTaskAttachments } from "../lib/use-task-attachments";
import { AttachmentPickerButton } from "./attachment-pickers";
import { useThemeColors } from "../styles/themes/use-theme-colors";

interface AttachmentRow {
  id?: string;
  title?: string;
  uri?: string;
  path?: string;
  projectId?: string;
  source?: "agent_write" | "manual_upload";
  agentName?: string;
  createdAt?: string;
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function relativeTime(when: string | null | undefined): string {
  if (!when) return "";
  const d = new Date(when);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = Date.now() - d.getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

function readAttachments(raw: Task["attachments"] | unknown): AttachmentRow[] {
  if (Array.isArray(raw)) return raw as AttachmentRow[];
  if (typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AttachmentRow[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Mirrors web's `TaskAttachmentsSection`. Reads `task.attachments`
 * directly (kept fresh by the WS `task.updated` write-through), shows
 * a list, and exposes Camera / Photo / File picker buttons when the
 * task has a project binding (uploads land in `/uploads/<taskId>/…`
 * under the project workspace, so a project is required).
 */
export function TaskAttachmentsSection({ task }: { task: Task }) {
  const c = useThemeColors();
  const upload = useUploadTaskAttachments();
  const items = readAttachments(task.attachments);
  const hasProject = !!task.projectId;

  const sorted = useMemo(
    () =>
      [...items].sort((a, b) => {
        const ta = a.createdAt ?? "";
        const tb = b.createdAt ?? "";
        if (ta < tb) return 1;
        if (ta > tb) return -1;
        return 0;
      }),
    [items],
  );

  // Nothing to show and no project to upload into — bail. Matches
  // web's behavior so the row doesn't render an empty section.
  if (sorted.length === 0 && !hasProject) return null;

  return (
    <View>
      <View className="flex-row items-center justify-between px-4 py-2 border-b border-border">
        <Text className="text-muted-foreground text-sm">Attachments</Text>
        {hasProject ? (
          <AttachmentPickerButton
            onAssetsPicked={(assets) =>
              upload.mutate(
                { taskId: task.id, assets },
                {
                  onError: (e) =>
                    Alert.alert(
                      "Upload failed",
                      e instanceof Error ? e.message : String(e),
                    ),
                },
              )
            }
            pending={upload.isPending}
            showSpinner
          />
        ) : (
          <Text className="text-muted-foreground text-xs">Needs a project</Text>
        )}
      </View>

      {sorted.length === 0 ? (
        <View className="px-4 py-3">
          <Text className="text-muted-foreground text-xs">
            Snap a photo, pick from your library, or upload a file.
          </Text>
        </View>
      ) : (
        sorted.map((att) => {
          const uri = att.uri;
          if (!uri) return null;
          const fallbackTitle = att.path
            ? basename(att.path)
            : att.title || uri;
          const displayTitle = att.title || fallbackTitle;
          const byline =
            att.source === "manual_upload"
              ? "uploaded by you"
              : att.agentName
                ? `by @${att.agentName}`
                : "added by agent";
          // Prefer the in-app file viewer when we have the project +
          // path pair (images render inline via /file/bytes with
          // bearer auth, text content via the JSON endpoint). Fall
          // back to the external browser only for older attachments
          // that pre-date the projectId field.
          const inAppProjectId = att.projectId ?? task.projectId ?? null;
          const handlePress = () => {
            if (inAppProjectId && att.path) {
              router.push({
                pathname: "/projects/[projectId]/file",
                params: { projectId: inAppProjectId, path: att.path },
              });
              return;
            }
            void handleOpen(uri);
          };
          return (
            <Pressable
              key={att.id ?? uri}
              onPress={handlePress}
              className="flex-row items-center px-4 py-2 border-b border-border/60 active:bg-muted/20"
            >
              <FileText color={c.mutedForeground} size={14} />
              <View className="flex-1 ml-3 min-w-0">
                <Text className="text-foreground text-sm" numberOfLines={1}>
                  {displayTitle}
                </Text>
                <Text
                  className="text-muted-foreground text-xs"
                  numberOfLines={1}
                >
                  {byline}
                  {att.createdAt ? ` · ${relativeTime(att.createdAt)}` : ""}
                </Text>
              </View>
              <ExternalLink color={c.mutedForeground} size={12} />
            </Pressable>
          );
        })
      )}
    </View>
  );
}

async function handleOpen(uri: string): Promise<void> {
  // uri is the web-style path "/projects/:id/file?path=…"; mobile needs
  // an absolute URL. The user's browser session (if any) is what
  // authenticates — bearer-only mobile sessions will hit the cloud's
  // login page first.
  const url = uri.startsWith("http") ? uri : `${CLOUD_URL}${uri}`;
  await WebBrowser.openBrowserAsync(url);
}

// Keep Loader2 exported alongside; consumers occasionally pull it from
// this module rather than reaching into lucide directly.
export { Loader2 };
