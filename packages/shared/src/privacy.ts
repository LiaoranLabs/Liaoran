import { z } from "zod";
import type { Locale, TranslationKey } from "./locales/schema";

export const PRIVACY_POLICY_VERSION = "2026-11-13";

export const LegalConfigSchema = z.object({
  operator: z.string().trim().min(1).max(200),
  supportEmail: z.email(),
  aiProviders: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
});

export type LegalConfig = z.infer<typeof LegalConfigSchema>;

export const DEFAULT_LEGAL_CONFIG: LegalConfig = {
  operator: "Rillwell Technology Pte. Ltd.",
  supportEmail: "hello@liaoran.com",
  aiProviders: ["Cloudflare"],
};

export interface RegistrationAgreement {
  version: string;
  providers: string[];
}

export type AgreementDocument = "terms" | "privacy";

export type LegalDocument = AgreementDocument | "delete-account";

export const AGREEMENT_DOCUMENT_LABEL_KEYS = {
  terms: "privacy.terms",
  privacy: "privacy.policy",
} as const satisfies Record<AgreementDocument, TranslationKey>;

export function legalDocumentPath(document: LegalDocument, locale: Locale) {
  return `/legal/${document}?locale=${locale}`;
}

export type AgreementTextPart =
  { text: string } | { document: AgreementDocument };

export function agreementTextParts(
  template: string,
  providers: readonly string[],
): AgreementTextPart[] {
  return template
    .replaceAll("{providers}", providers.join(", "))
    .split(/(\{terms\}|\{privacy\})/)
    .filter(Boolean)
    .map((part) =>
      part === "{terms}"
        ? { document: "terms" }
        : part === "{privacy}"
          ? { document: "privacy" }
          : { text: part },
    );
}

export const CONTENT_REPORT_REASONS = [
  "harmful",
  "sexual",
  "hate",
  "misleading",
  "other",
] as const;

export const ContentReportInputSchema = z
  .object({
    spaceId: z.string().trim().min(1).max(200).optional(),
    commentId: z.uuid().optional(),
    agentTaskId: z.uuid().optional(),
    reason: z.enum(CONTENT_REPORT_REASONS),
    details: z.string().trim().max(2000).default(""),
    content: z.string().max(20_000).optional(),
  })
  .refine((value) => Boolean(value.commentId) !== Boolean(value.agentTaskId), {
    message: "Provide one comment or agent run to report",
  });

export type ContentReportInput = z.infer<typeof ContentReportInputSchema>;

export const ACCOUNT_DELETION_CONFIRMATION = "DELETE";
export const ACCOUNT_DELETION_GRACE_DAYS = 30;

export const AccountDeletionInputSchema = z.object({
  confirmation: z.literal(ACCOUNT_DELETION_CONFIRMATION),
  appleAuthorizationCode: z.string().min(1).max(4096).optional(),
});

export class AiConsentRequiredError extends Error {
  constructor() {
    super(
      "Please sign in again to agree to the current terms and AI data processing.",
    );
    this.name = "AiConsentRequiredError";
  }
}
