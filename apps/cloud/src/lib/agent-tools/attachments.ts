

import { type AttachmentLite } from "@liaoran/shared/agent/tool-results";



export { type AttachmentLite };

export function readAttachments(raw: unknown): AttachmentLite[] {
  if (Array.isArray(raw)) return raw as AttachmentLite[];
  if (typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AttachmentLite[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}
