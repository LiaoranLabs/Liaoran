import { createElement, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { FilePreviewFrameSource } from "./file-preview-frame";

interface FilePreviewFrameProps {
  sandbox?: string;
  source: FilePreviewFrameSource;
  style?: StyleProp<ViewStyle>;
  title?: string;
}

const iframeStyle = {
  backgroundColor: "transparent",
  border: 0,
  flex: 1,
  height: "100%",
  width: "100%",
} as const;

export function FilePreviewFrame({
  sandbox,
  source,
  style,
  title = "File preview",
}: FilePreviewFrameProps) {
  const html = "html" in source ? source.html : null;
  const uri = "uri" in source ? source.uri : null;
  const headers = "uri" in source ? source.headers : undefined;
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!uri) {
      setObjectUrl(null);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let nextObjectUrl: string | null = null;
    setObjectUrl(null);
    setError(null);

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
        nextObjectUrl = URL.createObjectURL(blob);
        setObjectUrl(nextObjectUrl);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      controller.abort();
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
    };
  }, [headers, uri]);

  if (html == null && uri && objectUrl == null) {
    return (
      <View style={[style, { alignItems: "center", justifyContent: "center" }]}>
        {error ? (
          <Text className="text-destructive text-sm">{error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  return (
    <View style={style}>
      {createElement("iframe", {
        sandbox: html == null ? undefined : (sandbox ?? "allow-scripts allow-popups"),
        src: html == null ? objectUrl : undefined,
        srcDoc: html ?? undefined,
        style: iframeStyle,
        title,
      })}
    </View>
  );
}
