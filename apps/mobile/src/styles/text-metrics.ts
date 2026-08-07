/**
 * The ONE home of cross-platform text vertical-metric normalization.
 *
 * RN delegates text layout to CoreText (iOS) and Minikin (Android),
 * which disagree about where glyphs sit inside a line box:
 *
 *  - With an explicit lineHeight, iOS centers glyphs in the line box
 *    while Android pins the baseline low — the same fontSize/lineHeight
 *    pair renders at different vertical positions.
 *  - Android reserves extra ascent/descent space per font
 *    (includeFontPadding) that iOS has no concept of.
 *  - Android's EditText vertically centers multiline content and pads
 *    single-line content by default; iOS does neither.
 *  - Inline <View>s inside <Text> baseline-align on both platforms,
 *    but only Android/web expose verticalAlign — and on Android the
 *    baseline-inflated line gets CLIPPED (overflow: visible is
 *    unsupported there), cutting glyph descenders in half.
 *
 * Every rule that papers over one of these differences lives HERE.
 * Never hand-roll textAlignVertical / includeFontPadding / lineHeight
 * tricks / baseline nudges at a call site — extend this module.
 */
import {
  Platform,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

/**
 * A fixed-height, single-line TextInput that vertically centers its
 * text and placeholder on both platforms.
 *
 * Deliberately NO lineHeight: iOS centers naturally in a fixed-height
 * field only when none is set (an inherited leading-* skews it), and
 * Android centers via textAlignVertical with font padding stripped.
 * Vertical padding is zeroed so the height is the single source of
 * truth; horizontal padding stays with the caller.
 *
 * `iosOpticalLift` nudges the glyph box up by that many px on iOS
 * only — the box sits visually low in some fixed-height fields (e.g.
 * the rounded comment composer); calibrate on device per field.
 */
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

/**
 * Multiline TextInput content anchors to the TOP, like every editor:
 * Android's EditText vertically centers it by default; iOS already
 * starts at the top (the property is a no-op there).
 */
export const MULTILINE_INPUT_ALIGN_TOP = {
  textAlignVertical: "top",
} as const satisfies TextStyle;

/**
 * Multiline TextInput with explicit metrics: a fixed lineHeight keeps
 * auto-grow measurement (onContentSizeChange) stable across wrap
 * changes, and stripping Android's font padding makes the measured
 * content height match iOS. `align: "center"` is for auto-growing
 * chat-style composers whose single line should sit centered; editors
 * take the default top anchor. Padding/height stay with the caller.
 */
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

/**
 * A badge/pill <View> rendered INLINE inside a <Text> (so the text can
 * wrap around it).
 *
 *  - web: real inline layout; vertical-align middle plus a 2px optical
 *    lift (middle aligns to the x-height midpoint, low against
 *    cap-height).
 *  - native (BOTH platforms): the badge sits on the text baseline with
 *    no alignment control — RN Android's TextInlineViewPlaceholderSpan
 *    hard-codes `ascent = -height, descent = 0` (verticalAlign never
 *    reaches it; setting it is a no-op), and iOS attachments behave
 *    the same. `baselineNudge` (device-calibrated against the
 *    surrounding font/lineHeight) shifts the badge down to look
 *    centered.
 */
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

/**
 * Companion for the <Text> line that CONTAINS an inline badge.
 *
 * iOS: baseline alignment reserves the badge's full height as ascent,
 * inflating the line box above the text — `iosPullUp` (negative
 * marginTop) recenters the row.
 *
 * Android: the badge's inflated ascent (badge height + text descent >
 * lineHeight) makes CustomLineHeightSpan's half-leading math compress
 * the line back to the requested lineHeight FROM BOTH SIDES — the
 * line's descent collapses to ~2px and the text's descenders render
 * past the line box, where Android clips them at the view bounds
 * (glyphs like "g" lose their bottom half). `androidDescenderRoom`
 * extends the DRAW bounds with bottom padding (netted out of layout by
 * an equal negative margin) so those pixels stay visible without
 * changing the line metrics or the row height.
 */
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
