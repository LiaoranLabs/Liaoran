import { createContext, useContext } from "react";
import type { CaptureDefaults } from "../components/capture-sheet";

interface CaptureContextValue {
  /** Opens the capture sheet with the given defaults (e.g. dueDate). */
  open: (defaults?: CaptureDefaults) => void;
}

const CaptureContext = createContext<CaptureContextValue | null>(null);

export const CaptureProvider = CaptureContext.Provider;

export function useCapture(): CaptureContextValue {
  const ctx = useContext(CaptureContext);
  if (!ctx) {
    throw new Error("useCapture must be used inside a CaptureProvider");
  }
  return ctx;
}
