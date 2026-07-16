import { useEffect, useState } from "react";

interface AuthenticatedObjectUrlState {
  objectUrl: string | null;
  error: Error | null;
}

const IDLE: AuthenticatedObjectUrlState = { objectUrl: null, error: null };

/**
 * React Native Web ignores headers on Image/iframe sources. Fetches the
 * protected resource explicitly and exposes a same-origin blob URL; the
 * in-flight request is aborted and the URL revoked on change/unmount.
 * Only web component variants import this — native passes headers directly.
 */
export function useAuthenticatedObjectUrl(
  uri: string | null | undefined,
  headers: Record<string, string> | undefined,
  options?: { enabled?: boolean },
): AuthenticatedObjectUrlState {
  const enabled = options?.enabled ?? true;
  const [state, setState] = useState<AuthenticatedObjectUrlState>(IDLE);

  useEffect(() => {
    if (!uri || !enabled) {
      setState(IDLE);
      return;
    }

    const controller = new AbortController();
    let nextObjectUrl: string | null = null;
    setState(IDLE);

    void fetch(uri, {
      credentials: "include",
      headers,
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        nextObjectUrl = URL.createObjectURL(blob);
        setState({ objectUrl: nextObjectUrl, error: null });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setState({
          objectUrl: null,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      });

    return () => {
      controller.abort();
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
    };
  }, [enabled, headers, uri]);

  return state;
}
