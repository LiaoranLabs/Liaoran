import type { LucideIcon, LucideProps } from "lucide-react-native";
import { StyleSheet } from "react-native";
import type { SvgProps } from "react-native-svg";
import DiscordLogo from "@liaoran/shared/assets/community/discord.svg";
import XLogo from "@liaoran/shared/assets/community/x.svg";

function getIconFill({
  color,
  style,
}: {
  color: SvgProps["color"];
  style: SvgProps["style"];
}) {
  const styleColor = (
    StyleSheet.flatten(style) as { color?: SvgProps["color"] } | undefined
  )?.color;
  if (color && color !== "currentColor") return color;
  return styleColor ?? color ?? "currentColor";
}

function XBrandIconComponent({
  color = "currentColor",
  size = 24,
  style,
  ...props
}: LucideProps) {
  const fill = getIconFill({ color, style });
  return (
    <XLogo
      color={fill}
      fill={fill}
      height={size}
      style={style}
      width={size}
      {...props}
    />
  );
}

function DiscordBrandIconComponent({
  color = "currentColor",
  size = 24,
  style,
  ...props
}: LucideProps) {
  const fill = getIconFill({ color, style });
  return (
    <DiscordLogo
      color={fill}
      fill={fill}
      height={size}
      style={style}
      width={size}
      {...props}
    />
  );
}

export const XBrandIcon = XBrandIconComponent as LucideIcon;
export const DiscordBrandIcon = DiscordBrandIconComponent as LucideIcon;
