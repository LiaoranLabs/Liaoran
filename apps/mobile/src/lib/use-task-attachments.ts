import { refreshLocalData, type Task } from "@liaoran/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Platform } from "react-native";
import { tokens } from "../auth/tokens";
import { api } from "../api/client";
import { localFirstClient } from "./local-first";
import { CLOUD_URL } from "./env";
import {
  createTaskAttachmentFormData,
  type TaskAttachmentUploadAsset,
} from "./task-attachment-upload";

export interface AttachmentUploadResult {
  /** Server returns the freshly updated Task row. */
  task: unknown;
}

/**
 * Minimal subset of `DocumentPicker.DocumentPickerAsset` /
 * `ImagePicker.ImagePickerAsset` — both pickers populate `uri`, plus
 * a fileName + mimeType under different field names. On web they also
 * expose the underlying `File`. Callers normalize their picker's shape
 * into this before handing it off.
 */
export type UploadAsset = TaskAttachmentUploadAsset;

interface UploadVars {
  taskId: string;
  assets: UploadAsset[];
}

interface DeleteAttachmentVars {
  taskId: string;
  attachmentId: string;
}

/**
 * Mobile equivalent of `useUploadTaskAttachments` in apps/web. Posts a
 * multipart/form-data body to `/api/tasks/:id/attachments`. Access-token
 * auth, not cookies — the api client's `Origin: liaoran://` quirk
 * isn't needed because the worker's CSRF middleware only guards
 * Better-Auth endpoints.
 *
 * Native FormData accepts a `{ uri, name, type }` descriptor. Browser
 * FormData requires the actual File exposed by Expo's web pickers.
 */
export function useUploadTaskAttachments() {
  const queryClient = useQueryClient();
  return useMutation<AttachmentUploadResult, Error, UploadVars>({
    mutationFn: async ({ taskId, assets }) => {
      const accessToken = await tokens.getAccessToken();
      if (!accessToken) throw new Error("Not signed in");

      const form = await createTaskAttachmentFormData(
        assets,
        Platform.OS === "web" ? "web" : "native",
      );

      const res = await fetch(`${CLOUD_URL}/api/tasks/${taskId}/attachments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(Platform.OS === "web" ? {} : { Origin: "liaoran://" }),
          // DO NOT set Content-Type — platform fetch fills in the
          // multipart boundary when body is a FormData.
        },
        body: form,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const task = (await res.json()) as unknown;
      return { task };
    },
    onSuccess: async () => {
      await refreshLocalData(localFirstClient);
      queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

export function useDeleteTaskAttachment() {
  const queryClient = useQueryClient();
  return useMutation<Task, Error, DeleteAttachmentVars>({
    mutationFn: ({ taskId, attachmentId }) =>
      api.delete<Task>(
        `/tasks/${taskId}/attachments/${encodeURIComponent(attachmentId)}`,
      ),
    onSuccess: async () => {
      await refreshLocalData(localFirstClient);
      queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}
