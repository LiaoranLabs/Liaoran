import type { Task } from "@liaoran/shared";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ExternalLink, FileText, Loader2, X } from "lucide-react-native";
import { useMemo } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import { CLOUD_URL } from "../lib/env";
import {
  useDeleteTaskAttachment,
  useUploadTaskAttachments,
} from "../lib/use-task-attachments";
import { useI18n } from "../lib/i18n";
import { AttachmentPickerButton } from "./attachment-pickers";
import { Icon as UiIcon } from "./ui/icon";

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
 * directly (kept fresh by the WS `task.updated` write-through) and
 * shows the uploaded file list. The Attach trigger lives in the task
 * chip row so metadata edits and task-scoped actions stay together.
 */
export function TaskAttachmentsSection({ task }: { task: Task }) {
  const { t } = useI18n();
  const items = readAttachments(task.attachments);
  const deleteAttachment = useDeleteTaskAttachment();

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

  if (sorted.length === 0) return null;

  function confirmDelete(att: AttachmentRow, title: string) {
    if (!att.id) return;
    Alert.alert("Remove attachment?", `Remove "${title}" from this task?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () =>
          deleteAttachment.mutate(
            { taskId: task.id, attachmentId: att.id as string },
            {
              onError: (e) =>
                Alert.alert(
                  "Remove failed",
                  e instanceof Error ? e.message : String(e),
                ),
            },
          ),
      },
    ]);
  }

  return (
    <View>
      <View className="flex-row items-center justify-between px-4 py-2.5 border-b border-border">
        <Text className="text-muted-foreground text-base">Attachments</Text>
      </View>

      {sorted.map((att) => {
        const uri = att.uri;
        if (!uri) return null;
        const fallbackTitle = att.path ? basename(att.path) : att.title || uri;
        const displayTitle = att.title || fallbackTitle;
        const byline =
          att.source === "manual_upload"
            ? "uploaded by you"
            : att.agentName
              ? `by @${localizeDefaultAgentName(att.agentName, t("brand.agentName"))}`
              : "added by agent";
        // Prefer in-app viewers whenever the attachment has a path.
        // Projectless manual uploads use the workspace file screen;
        // older URI-only attachments still fall back to the browser.
        const inAppProjectId = att.projectId ?? task.projectId ?? null;
        const handlePress = () => {
          if (inAppProjectId && att.path) {
            router.push({
              pathname: "/projects/[projectId]/file",
              params: { projectId: inAppProjectId, path: att.path },
            });
            return;
          }
          if (att.path) {
            router.push({
              pathname: "/workspace/file",
              params: { path: att.path },
            });
            return;
          }
          void handleOpen(uri);
        };
        const removing =
          deleteAttachment.isPending &&
          deleteAttachment.variables?.attachmentId === att.id;
        return (
          <View
            key={att.id ?? uri}
            className="flex-row items-stretch border-b border-border/60"
          >
            <Pressable
              onPress={handlePress}
              className="flex-1 flex-row items-center py-3 pl-4 pr-2 active:bg-muted/20"
            >
              <UiIcon
                as={FileText}
                className="text-muted-foreground"
                size={16}
              />
              <View className="flex-1 ml-3 min-w-0">
                <Text className="text-foreground text-base" numberOfLines={1}>
                  {displayTitle}
                </Text>
                <Text
                  className="text-muted-foreground text-sm"
                  numberOfLines={1}
                >
                  {byline}
                  {att.createdAt ? ` · ${relativeTime(att.createdAt)}` : ""}
                </Text>
              </View>
              <UiIcon
                as={ExternalLink}
                className="text-muted-foreground"
                size={14}
              />
            </Pressable>
            {att.id && (
              <Pressable
                accessibilityLabel={`Remove ${displayTitle}`}
                disabled={deleteAttachment.isPending}
                onPress={() => confirmDelete(att, displayTitle)}
                className="items-center justify-center px-4 active:bg-muted/20"
                style={{ opacity: deleteAttachment.isPending ? 0.5 : 1 }}
              >
                {removing ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <UiIcon as={X} className="text-muted-foreground" size={16} />
                )}
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

export function TaskAttachmentPickerChip({ task }: { task: Task }) {
  const upload = useUploadTaskAttachments();

  return (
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
  );
}

async function handleOpen(uri: string): Promise<void> {
  // uri is the web-style path "/projects/:id/file?path=…"; mobile needs
  // an absolute URL. The user's browser session (if any) is what
  // authenticates — access-token mobile sessions will hit the cloud's
  // login page first.
  const url = uri.startsWith("http") ? uri : `${CLOUD_URL}${uri}`;
  await WebBrowser.openBrowserAsync(url);
}

// Keep Loader2 exported alongside; consumers occasionally pull it from
// this module rather than reaching into lucide directly.
export { Loader2 };
