import type { ComponentType } from "react";
import type { SvgProps } from "react-native-svg";
import AppleLogo from "../../assets/oauth/apple-logo-white.svg";
import GithubLogo from "../../assets/oauth/github-invertocat-white.svg";
import GoogleLogo from "../../assets/oauth/google-g.svg";

type SocialProviderLogoProps = {
  provider: string;
  size?: number;
};

const SOCIAL_PROVIDER_LOGOS = {
  github: GithubLogo,
  google: GoogleLogo,
  apple: AppleLogo,
} satisfies Record<string, ComponentType<SvgProps>>;

export function SocialProviderLogo({
  provider,
  size = 20,
}: SocialProviderLogoProps) {
  const Logo =
    SOCIAL_PROVIDER_LOGOS[provider as keyof typeof SOCIAL_PROVIDER_LOGOS];
  if (!Logo) return null;

  return <Logo height={size} width={size} />;
}
