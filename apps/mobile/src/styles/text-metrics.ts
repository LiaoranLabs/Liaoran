
import {
  Platform,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";


export function singleLineInputStyle(options: {
  height: number;
  fontSize: number;
  iosOpticalLift?: number;
}): TextStyle {
  return {
    height: options.height,
    fontSize: options.fontSize,
    paddingTop: 0,
    paddingBottom:
      Platform.OS === "ios" ? (options.iosOpticalLift ?? 0) : 0,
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


export function inlineTextBadgeStyle(
  baselineNudge: number,
): StyleProp<ViewStyle> {
  if (Platform.OS === "web") {
    return {
      verticalAlign: "middle",
      transform: [{ translateY: -2 }],
    } as unknown as StyleProp<ViewStyle>;
  }
  return { transform: [{ translateY: baselineNudge }] };
}


export function inlineBadgeLineStyle(options: {
  iosPullUp: number;
  androidDescenderRoom: number;
}): StyleProp<TextStyle> | undefined {
  if (Platform.OS === "ios") return { marginTop: options.iosPullUp };
  if (Platform.OS === "android") {
    return {
      paddingBottom: options.androidDescenderRoom,
      marginBottom: -options.androidDescenderRoom,
    };
  }
  return undefined;
}
