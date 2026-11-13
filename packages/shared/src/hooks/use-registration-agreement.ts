import { useEffect, useState } from "react";
import type { RegistrationAgreement } from "../privacy.ts";

export interface AgreementStorage {
  load: () => string | null | Promise<string | null>;
  save: (version: string | null) => unknown;
}

export interface RegistrationAgreementGate {
  agreement: RegistrationAgreement | undefined;
  accepted: boolean;
  promptOpen: boolean;
  setAccepted: (accepted: boolean) => void;
  run: (action: () => unknown) => void;
  acceptAndContinue: () => void;
  dismiss: () => void;
}

export function useRegistrationAgreement(
  agreement: RegistrationAgreement | undefined,
  storage: AgreementStorage,
): RegistrationAgreementGate {
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const [pending, setPending] = useState<(() => unknown) | null>(null);
  const accepted = !!agreement && agreement.version === acceptedVersion;

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(storage.load)
      .then((stored) => {
        if (active && stored)
          setAcceptedVersion((current) => current ?? stored);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [storage]);

  function remember(version: string | null) {
    setAcceptedVersion(version);
    Promise.resolve()
      .then(() => storage.save(version))
      .catch(() => undefined);
  }

  return {
    agreement,
    accepted,
    promptOpen: pending !== null,
    setAccepted: (value) =>
      remember(value && agreement ? agreement.version : null),
    run: (action) => {
      if (!agreement) return;
      if (accepted) action();
      else setPending(() => action);
    },
    acceptAndContinue: () => {
      if (!agreement) return;
      remember(agreement.version);
      setPending(null);
      pending?.();
    },
    dismiss: () => setPending(null),
  };
}
