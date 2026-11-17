import { File as NativeFile } from "expo-file-system";

export interface TaskAttachmentUploadAsset {
  uri: string;
  name: string;
  mimeType?: string;

  file?: File;
}

export type TaskAttachmentUploadPlatform = "web" | "native";

interface PreparedTaskAttachmentPart {
  filename?: string;
  value: Blob;
}

async function browserFileForAsset(
  asset: TaskAttachmentUploadAsset,
  fetchImpl: typeof fetch,
): Promise<File> {
  if (asset.file) return asset.file;

  const response = await fetchImpl(asset.uri);
  if (!response.ok) {
    throw new Error(
      `Unable to read "${asset.name || "file"}" for upload (HTTP ${response.status}).`,
    );
  }
  const blob = await response.blob();
  return new File([blob], asset.name || "file", {
    type: asset.mimeType || blob.type || "application/octet-stream",
  });
}

export async function appendTaskAttachmentFile(
  form: FormData,
  asset: TaskAttachmentUploadAsset,
  platform: TaskAttachmentUploadPlatform,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const part = await prepareTaskAttachmentPart(asset, platform, fetchImpl);
  appendPreparedPart(form, part);
}

async function prepareTaskAttachmentPart(
  asset: TaskAttachmentUploadAsset,
  platform: TaskAttachmentUploadPlatform,
  fetchImpl: typeof fetch,
): Promise<PreparedTaskAttachmentPart> {
  if (platform === "web") {
    const file = await browserFileForAsset(asset, fetchImpl);
    return {
      filename: asset.name || file.name || "file",
      value: file,
    };
  }

  const file = new NativeFile(asset.uri);
  return {
    value: {
      name: asset.name || file.name || "file",
      type: asset.mimeType || file.type || "application/octet-stream",
      bytes: () => file.bytes(),
    } as unknown as Blob,
  };
}

function appendPreparedPart(
  form: FormData,
  part: PreparedTaskAttachmentPart,
): void {
  if (part.filename) {
    form.append("files", part.value, part.filename);
    return;
  }
  form.append("files", part.value);
}

export async function createTaskAttachmentFormData(
  assets: TaskAttachmentUploadAsset[],
  platform: TaskAttachmentUploadPlatform,
  fetchImpl: typeof fetch = fetch,
): Promise<FormData> {
  const parts = await Promise.all(
    assets.map((asset) =>
      prepareTaskAttachmentPart(asset, platform, fetchImpl),
    ),
  );
  const form = new FormData();
  for (const part of parts) appendPreparedPart(form, part);
  return form;
}
