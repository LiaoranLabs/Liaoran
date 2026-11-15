import { Platform, type TextStyle } from "react-native";

export function singleLineInputStyle(options: {
  height: number;
  fontSize: number;
  iosOpticalLift?: number;
}): TextStyle {
  return {
    height: options.height,
    fontSize: options.fontSize,
    paddingTop: 0,
    paddingBottom: Platform.OS === "ios" ? (options.iosOpticalLift ?? 0) : 0,
    ...(Platform.OS === "android"
      ? { textAlignVertical: "center" as const, includeFontPadding: false }
      : null),
  };
}

export const MULTILINE_INPUT_ALIGN_TOP = {
  textAlignVertical: "top",
} as const satisfies TextStyle;

export function multilineInputStyle(options: {
  fontSize: number;
  lineHeight: number;
  align?: "top" | "center";
}): TextStyle {
  return {
    fontSize: options.fontSize,
    lineHeight: options.lineHeight,
    textAlignVertical: options.align ?? "top",
    ...(Platform.OS === "android" ? { includeFontPadding: false } : null),
  };
}
