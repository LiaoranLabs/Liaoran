import * as WebBrowser from "expo-web-browser";
import {
  legalDocumentPath,
  type LegalDocument,
  type Locale,
} from "@liaoran/shared";
import { CLOUD_URL } from "./env";

export function openLegalDocument(
  document: LegalDocument,
  locale: Locale,
): Promise<WebBrowser.WebBrowserResult> {
  return WebBrowser.openBrowserAsync(
    new URL(legalDocumentPath(document, locale), CLOUD_URL).toString(),
  );
}
