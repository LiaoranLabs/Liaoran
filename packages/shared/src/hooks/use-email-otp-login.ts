import { useState } from "react";
import { classifyAuthEmailError } from "../auth";
import type { TranslationKey } from "../locales/schema";

export type EmailOtpStep = "email" | "verify";


export interface EmailOtpClient {

  sendOtp(email: string): Promise<void>;
  verifyOtp(email: string, code: string): Promise<void>;
}

export interface EmailOtpLogin {
  step: EmailOtpStep;
  email: string;
  code: string;
  busy: boolean;

  errorKey: TranslationKey | null;
  noticeKey: TranslationKey | null;
  setEmail: (value: string) => void;
  setCode: (value: string) => void;
  submitEmail: () => void;
  submitVerify: () => void;
  resendCode: () => void;
  backToEmail: () => void;

  clearMessages: () => void;
}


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
