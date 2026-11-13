import {
  AGREEMENT_DOCUMENT_LABEL_KEYS,
  agreementTextParts,
  legalDocumentPath,
  type TranslationKey,
} from "@liaoran/shared";
import type { RegistrationAgreementGate } from "@liaoran/shared/hooks/use-registration-agreement";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";

function AgreementText({
  template,
  providers,
}: {
  template: TranslationKey;
  providers: readonly string[];
}) {
  const { t, locale } = useI18n();
  return agreementTextParts(t(template), providers).map((part) =>
    "text" in part ? (
      part.text
    ) : (
      <a
        key={part.document}
        href={legalDocumentPath(part.document, locale)}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => event.stopPropagation()}
        className="text-foreground underline underline-offset-2"
      >
        {t(AGREEMENT_DOCUMENT_LABEL_KEYS[part.document])}
      </a>
    ),
  );
}

export function RegistrationAgreementField({
  gate,
}: {
  gate: RegistrationAgreementGate;
}) {
  if (!gate.agreement) return null;
  return (
    <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
      <Checkbox
        id="registration-agreement"
        checked={gate.accepted}
        onCheckedChange={gate.setAccepted}
        className="mt-0.5"
      />
      <label htmlFor="registration-agreement">
        <AgreementText
          template="login.agreement.accept"
          providers={gate.agreement.providers}
        />
      </label>
    </div>
  );
}

export function RegistrationAgreementPrompt({
  gate,
}: {
  gate: RegistrationAgreementGate;
}) {
  const { t } = useI18n();
  const agreeButtonRef = useRef<HTMLButtonElement>(null);
  if (!gate.agreement) return null;
  return (
    <Dialog
      open={gate.promptOpen}
      onOpenChange={(open) => !open && gate.dismiss()}
    >
      <DialogContent showCloseButton={false} initialFocus={agreeButtonRef}>
        <DialogHeader>
          <DialogTitle>{t("login.agreement.title")}</DialogTitle>
          <DialogDescription>
            <AgreementText
              template="privacy.ai.description"
              providers={gate.agreement.providers}
            />
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          <AgreementText
            template="login.agreement.review"
            providers={gate.agreement.providers}
          />
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={gate.dismiss}>
            {t("common.cancel")}
          </Button>
          <Button ref={agreeButtonRef} onClick={gate.acceptAndContinue}>
            {t("login.agreement.continue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
