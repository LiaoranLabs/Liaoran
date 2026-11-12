import type { LucideIcon, LucideProps } from "lucide-react-native";
import Logo from "../../../../logo.svg";

function LiaoranIconComponent({ size = 24, ...props }: LucideProps) {
  return <Logo width={size} height={size} {...props} />;
}

export const LiaoranIcon = LiaoranIconComponent as LucideIcon;
