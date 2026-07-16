export interface TaskAttachmentUploadAsset {
  uri: string;
  name: string;
  mimeType?: string;
  /** Browser File supplied by Expo's web pickers. */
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

  // Expo's current web pickers provide `file`, but retain a blob/data URI
  // fallback for older assets and callers restored from in-memory state.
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

/**
 * Browser FormData only accepts strings and Blob/File values; appending
 * React Native's `{ uri, name, type }` descriptor stringifies it to
 * "[object Object]". Native fetch needs that descriptor, so keep the two
 * platform representations explicit at the FormData boundary.
 */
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

  return {
    value: {
      uri: asset.uri,
      name: asset.name || "file",
      type: asset.mimeType || "application/octet-stream",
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
  // Resolve browser blob URIs concurrently, then append in selection order.
  // Order matters when two selected files share a name and the latter wins.
  const parts = await Promise.all(
    assets.map((asset) =>
      prepareTaskAttachmentPart(asset, platform, fetchImpl),
    ),
  );
  const form = new FormData();
  for (const part of parts) appendPreparedPart(form, part);
  return form;
}
