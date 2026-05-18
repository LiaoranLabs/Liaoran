import { useMutation } from "@tanstack/react-query";
import { tokens } from "../auth/tokens";
import { CLOUD_URL } from "./env";

export interface AttachmentUploadResult {
  /** Server returns the freshly updated Task row; the WS `task.updated`
   *  broadcast also writes the same data through `tasksCollection`, so
   *  the caller usually doesn't need to consume this directly. */
  task: unknown;
}

/**
 * Minimal subset of `DocumentPicker.DocumentPickerAsset` /
 * `ImagePicker.ImagePickerAsset` — both pickers populate `uri`, plus
 * a fileName + mimeType under different field names. Callers
 * normalize their picker's shape into this before handing it off.
 */
export interface UploadAsset {
  uri: string;
  name: string;
  mimeType?: string;
}

interface UploadVars {
  taskId: string;
  assets: UploadAsset[];
}

/**
 * Mobile equivalent of `useUploadTaskAttachments` in apps/web. Posts a
 * multipart/form-data body to `/api/tasks/:id/attachments`. Bearer
 * auth, not cookies — the api client's `Origin: liaoran://` quirk
 * isn't needed because the worker's CSRF middleware only guards
 * Better-Auth endpoints.
 *
 * RN's FormData accepts a `{ uri, name, type }` object as a part and
 * turns it into a multipart upload that points at the local file URI;
 * works for both DocumentPicker and ImagePicker results.
 */
export function useUploadTaskAttachments() {
  return useMutation<AttachmentUploadResult, Error, UploadVars>({
    mutationFn: async ({ taskId, assets }) => {
      const bearer = await tokens.getBearer();
      if (!bearer) throw new Error("Not signed in");

      const form = new FormData();
      for (const asset of assets) {
        form.append("files", {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          uri: asset.uri,
          name: asset.name || "file",
          type: asset.mimeType || "application/octet-stream",
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      }

      const res = await fetch(`${CLOUD_URL}/api/tasks/${taskId}/attachments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bearer}`,
          Origin: "liaoran://",
          // DO NOT set Content-Type — RN's fetch fills in the multipart
          // boundary header automatically when body is a FormData.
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
  });
}
