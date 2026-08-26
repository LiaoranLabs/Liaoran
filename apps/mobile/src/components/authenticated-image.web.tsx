import { useEffect, useRef } from "react";
import { Image } from "react-native";
import { useAuthenticatedObjectUrl } from "../lib/use-authenticated-object-url";
import type { AuthenticatedImageProps } from "./authenticated-image";


export function AuthenticatedImage({
  headers,
  onRequestError,
  uri,
  ...imageProps
}: AuthenticatedImageProps) {
  const { objectUrl, error } = useAuthenticatedObjectUrl(uri, headers, {
    enabled: Boolean(headers),
  });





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
