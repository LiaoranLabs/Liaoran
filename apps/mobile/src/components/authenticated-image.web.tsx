import { useEffect, useState } from "react";
import { Image } from "react-native";
import type { AuthenticatedImageProps } from "./authenticated-image";

/**
 * React Native Web ignores headers on Image sources. Fetch the protected
 * resource explicitly, then hand Image a same-origin blob URL instead.
 */
export function AuthenticatedImage({
  headers,
  onRequestError,
  uri,
  ...imageProps
}: AuthenticatedImageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!headers) {
      setObjectUrl(null);
      return;
    }

    const controller = new AbortController();
    let nextObjectUrl: string | null = null;
    setObjectUrl(null);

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
        setObjectUrl(nextObjectUrl);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Keep the muted image placeholder visible. Opening the row still
        // routes to the full viewer, which owns its richer error state.
        onRequestError?.(
          error instanceof Error ? error : new Error(String(error)),
        );
      });

    return () => {
      controller.abort();
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
    };
  }, [headers, onRequestError, uri]);

  if (!objectUrl) return null;
  const { onError, ...restImageProps } = imageProps;
  return (
    <Image
      {...restImageProps}
      onError={(event) => {
        onError?.(event);
        onRequestError?.(new Error(event.nativeEvent.error));
      }}
      source={{ uri: objectUrl }}
    />
  );
}
