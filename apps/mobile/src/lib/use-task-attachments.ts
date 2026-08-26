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

  task: unknown;
}


export type UploadAsset = TaskAttachmentUploadAsset;

interface UploadVars {
  taskId: string;
  assets: UploadAsset[];
}

interface DeleteAttachmentVars {
  taskId: string;
  attachmentId: string;
}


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
