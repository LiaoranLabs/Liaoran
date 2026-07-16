import { Image, type ImageProps } from "react-native";

export interface AuthenticatedImageProps extends Omit<ImageProps, "source"> {
  headers?: Record<string, string>;
  onRequestError?: (error: Error) => void;
  uri: string;
}

export function AuthenticatedImage({
  headers,
  onRequestError,
  uri,
  ...imageProps
}: AuthenticatedImageProps) {
  if (!headers) return null;
  const { onError, ...restImageProps } = imageProps;
  return (
    <Image
      {...restImageProps}
      onError={(event) => {
        onError?.(event);
        onRequestError?.(new Error(event.nativeEvent.error));
      }}
      source={{ headers, uri }}
    />
  );
}
