import { useState } from "react";
import { classifyAuthEmailError } from "../auth";
import type { TranslationKey } from "../locales/schema";

export type EmailOtpStep = "email" | "verify";

/**
 * Platform adapter for the passwordless email flow. Both calls THROW on
 * failure: the mobile client already does; web's better-auth client
 * returns `{ error }` — its adapter throws that value so
 * `classifyAuthEmailError` sees the same shapes on every platform.
 */
export interface EmailOtpClient {
  /** sign-in OTP: sends a code whether or not the email has an account
   * (the account is created on verify). */
  sendOtp(email: string): Promise<void>;
  verifyOtp(email: string, code: string): Promise<void>;
}

export interface EmailOtpLogin {
  step: EmailOtpStep;
  email: string;
  code: string;
  busy: boolean;
  /** Untranslated — each client applies its own `t`. Mutually
   * exclusive with `noticeKey`. */
  errorKey: TranslationKey | null;
  noticeKey: TranslationKey | null;
  setEmail: (value: string) => void;
  setCode: (value: string) => void;
  submitEmail: () => void;
  submitVerify: () => void;
  resendCode: () => void;
  backToEmail: () => void;
  /** Clear error/notice without changing step — e.g. when the user
   * pivots to a social button and its flow now owns the messaging. */
  clearMessages: () => void;
}

/**
 * The login state machine both platforms share: `email` collects the
 * address, `verify` the code (which signs an existing account in or
 * creates a new one). Views own rendering and navigation; everything
 * that could drift between web and mobile — step transitions, error
 * classification, dev-code prefill, resend notices — lives here.
 */
export function useEmailOtpLogin({
  client,
  devVerificationCode,
  onSignedIn,
  onStepChange,
}: {
  client: EmailOtpClient;
  devVerificationCode?: string;
  onSignedIn: () => void;
  onStepChange?: (step: EmailOtpStep) => void;
}): EmailOtpLogin {
  const [step, setStep] = useState<EmailOtpStep>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const [noticeKey, setNoticeKey] = useState<TranslationKey | null>(null);
  const [busy, setBusy] = useState(false);

  function goToStep(next: EmailOtpStep) {
    setStep(next);
    onStepChange?.(next);
  }

  function reportError(e: unknown) {
    setNoticeKey(null);
    setErrorKey(classifyAuthEmailError(e) ?? "login.failed");
  }

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      await fn();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }

  function submitEmail() {
    if (!email.trim()) return;
    void run(async () => {
      await client.sendOtp(email.trim());
      setNoticeKey(null);
      // Dev environments pin the code — pre-fill so the tap-through is
      // one button instead of a copy-paste.
      setCode(devVerificationCode ?? "");
      goToStep("verify");
    });
  }

  function submitVerify() {
    if (!code.trim()) return;
    void run(async () => {
      await client.verifyOtp(email.trim(), code.trim());
      onSignedIn();
    });
  }

  function resendCode() {
    void run(async () => {
      await client.sendOtp(email.trim());
      setNoticeKey("login.verify.resent");
    });
  }

  function backToEmail() {
    goToStep("email");
    setCode("");
    setErrorKey(null);
    setNoticeKey(null);
  }

  function clearMessages() {
    setErrorKey(null);
    setNoticeKey(null);
  }

  return {
    step,
    email,
    code,
    busy,
    errorKey,
    noticeKey,
    setEmail,
    setCode,
    submitEmail,
    submitVerify,
    resendCode,
    backToEmail,
    clearMessages,
  };
}
