import { useEffect, useRef } from "react";
import { Image } from "react-native";
import { useAuthenticatedObjectUrl } from "../lib/use-authenticated-object-url";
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
  const { objectUrl, error } = useAuthenticatedObjectUrl(uri, headers, {
    enabled: Boolean(headers),
  });

  // The callback lives in a ref so an inline arrow from the parent cannot
  // retrigger the fetch effect; errors keep the muted image placeholder
  // visible, and opening the row still routes to the full viewer, which owns
  // its richer error state.
  const onRequestErrorRef = useRef(onRequestError);
  onRequestErrorRef.current = onRequestError;
  useEffect(() => {
    if (error) onRequestErrorRef.current?.(error);
  }, [error]);

  if (!objectUrl) return null;
  const { onError, ...restImageProps } = imageProps;
  return (
    <Image
      {...restImageProps}
      onError={(event) => {
        onError?.(event);
        onRequestErrorRef.current?.(new Error(event.nativeEvent.error));
      }}
      source={{ uri: objectUrl }}
    />
  );
}
