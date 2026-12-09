import { HTML_PREVIEW_SANDBOX } from "@liaoran/shared/files/file-preview";
import { createElement } from "react";
import {
  ActivityIndicator,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useAuthenticatedObjectUrl } from "../lib/use-authenticated-object-url";
import type { FilePreviewFrameSource } from "./file-preview-frame";

interface FilePreviewFrameProps {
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
  source,
  style,
  title = "File preview",
}: FilePreviewFrameProps) {
  const html = "html" in source ? source.html : null;
  const uri = "uri" in source ? source.uri : null;
  const headers = "uri" in source ? source.headers : undefined;
  const { objectUrl, error } = useAuthenticatedObjectUrl(uri, headers);

  if (html == null && uri && objectUrl == null) {
    return (
      <View style={[style, { alignItems: "center", justifyContent: "center" }]}>
        {error ? (
          <Text className="text-destructive text-sm">{error.message}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  return (
    <View style={style}>
      {createElement("iframe", {
        sandbox: html == null ? undefined : HTML_PREVIEW_SANDBOX,
        src: html == null ? objectUrl : undefined,
        srcDoc: html ?? undefined,
        style: iframeStyle,
        title,
      })}
    </View>
  );
}
