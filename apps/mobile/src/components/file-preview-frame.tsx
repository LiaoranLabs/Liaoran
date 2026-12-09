import type { StyleProp, ViewStyle } from "react-native";
import {
  WebView,
  type WebViewNavigation,
  type WebViewProps,
} from "react-native-webview";

export type FilePreviewFrameSource =
  { html: string } | { headers?: Record<string, string>; uri: string };

interface FilePreviewFrameProps {
  allowFileAccess?: boolean;
  allowsInlineMediaPlayback?: boolean;
  domStorageEnabled?: boolean;
  javaScriptEnabled?: boolean;
  onOpenExternalUrl?: (url: string) => void;
  source: FilePreviewFrameSource;
  style?: StyleProp<ViewStyle>;
  title?: string;
}

export function FilePreviewFrame({
  allowFileAccess = false,
  allowsInlineMediaPlayback = false,
  domStorageEnabled = false,
  javaScriptEnabled = false,
  onOpenExternalUrl,
  source,
  style,
}: FilePreviewFrameProps) {
  const webViewProps: WebViewProps = {
    source,
    style,
    originWhitelist: ["*"],
    javaScriptEnabled,
    domStorageEnabled,
    allowFileAccess,
    allowsInlineMediaPlayback,
  };

  if (onOpenExternalUrl) {
    webViewProps.onOpenWindow = ({ nativeEvent: { targetUrl } }) => {
      if (/^https?:\/\//i.test(targetUrl)) onOpenExternalUrl(targetUrl);
    };
    webViewProps.onShouldStartLoadWithRequest = (req: WebViewNavigation) => {
      if (req.url === "about:blank") return true;
      if (req.url.startsWith("data:")) return true;
      onOpenExternalUrl(req.url);
      return false;
    };
  }

  return <WebView {...webViewProps} />;
}
