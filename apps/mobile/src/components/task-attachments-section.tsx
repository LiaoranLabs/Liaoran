import type { Task } from "@liaoran/shared";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { ExternalLink, FileImage, FileText, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "../lib/env";
import {
  attachmentImageBytesUrl,
  resolveAttachmentImagePreviewPath,
  resolveAttachmentWorkspacePath,
} from "@liaoran/shared/files/task-attachment-preview";
import {
  useDeleteTaskAttachment,
  useUploadTaskAttachments,
} from "../lib/use-task-attachments";
import { useI18n } from "../lib/i18n";
import { AuthenticatedImage } from "./authenticated-image";
import { AttachmentPickerButton } from "./attachment-pickers";
import { Icon as UiIcon } from "./ui/icon";

interface AttachmentRow {
  id?: string;
  title?: string;
  uri?: string;
  path?: string;
  mimeType?: string;
  projectId?: string;
  source?: "agent_write" | "manual_upload";
  agentName?: string;
  createdAt?: string;
  updatedAt?: string;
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
 * directly from local-db and
 * shows the uploaded file list. The Attach trigger lives in the task
 * chip row so metadata edits and task-scoped actions stay together.
 */
export function taskHasAttachments(task: Task): boolean {
  return readAttachments(task.attachments).length > 0;
}

export function TaskAttachmentsSection({ task }: { task: Task }) {
  const { t } = useI18n();
  const items = readAttachments(task.attachments);
  const deleteAttachment = useDeleteTaskAttachment();
  const [accessToken, setAccessToken] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void tokens.getAccessToken().then((token) => {
      if (!cancelled) setAccessToken(token);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const imageHeaders = useMemo(
    () =>
      accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    [accessToken],
  );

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
      {/* Header rhythm matches the description section: same padding,
          same muted title, same inline icon+text affordance on the
          right (Edit there, Add here). */}
      <View className="flex-row items-center justify-between px-4 pt-3.5 pb-2">
        <Text className="text-muted-foreground text-base">Attachments</Text>
        <TaskAttachmentPickerChip task={task} inlineLabel={t("common.add")} />
      </View>

      {sorted.map((att) => {
        const uri = att.uri;
        if (!uri) return null;
        const workspacePath = resolveAttachmentWorkspacePath(att);
        const imagePath = resolveAttachmentImagePreviewPath(
          att,
          Platform.OS === "web" ? "web" : "mobile",
        );
        const fallbackTitle = att.path ? basename(att.path) : att.title || uri;
        const displayTitle = att.title || fallbackTitle;
        const byline =
          att.source === "manual_upload"
            ? "uploaded by you"
            : att.agentName
              ? `by @${localizeDefaultAgentName(att.agentName, t("brand.agentName"))}`
              : "added by agent";
        // Prefer the workspace file viewer whenever the attachment has a path;
        // older URI-only attachments still fall back to the browser.
        const handlePress = () => {
          if (workspacePath) {
            router.push({
              pathname: "/workspace/file",
              params: { path: workspacePath },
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
            className="flex-row items-stretch border-b border-hairline"
          >
            <Pressable
              onPress={handlePress}
              className="flex-1 flex-row items-center py-3 pl-4 pr-2 active:bg-muted/20"
            >
              {imagePath ? (
                <View className="relative size-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/20">
                  <UiIcon
                    as={FileImage}
                    className="text-muted-foreground"
                    size={18}
                  />
                  <AuthenticatedImage
                    accessibilityIgnoresInvertColors
                    accessibilityLabel={displayTitle}
                    headers={imageHeaders}
                    resizeMode="cover"
                    style={StyleSheet.absoluteFillObject}
                    uri={attachmentImageBytesUrl(imagePath, {
                      baseUrl: CLOUD_URL,
                      version: att.updatedAt ?? att.createdAt,
                    })}
                  />
                </View>
              ) : (
                <UiIcon
                  as={FileText}
                  className="text-muted-foreground"
                  size={16}
                />
              )}
              <View className="ml-3 min-w-0 flex-1">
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

export function TaskAttachmentPickerChip({
  task,
  iconOnly,
  inlineLabel,
}: {
  task: Task;
  iconOnly?: boolean;
  inlineLabel?: string;
}) {
  const upload = useUploadTaskAttachments();

  return (
    <AttachmentPickerButton
      iconOnly={iconOnly}
      inlineLabel={inlineLabel}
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
  // Relative app paths need an absolute URL before handing them to the browser.
  const url = uri.startsWith("http") ? uri : `${CLOUD_URL}${uri}`;
  await WebBrowser.openBrowserAsync(url);
}
