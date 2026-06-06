import { cn } from "@/lib/utils";

export type SocialProviderLogoName = "github" | "google" | "apple";

type SocialProviderLogoProps = {
  provider: SocialProviderLogoName;
  className?: string;
  "data-testid"?: string;
};

const SOCIAL_PROVIDER_LOGO_SOURCES = {
  github: "/oauth/github-invertocat-white.svg",
  google: "/oauth/google-g.svg",
  apple: "/oauth/apple-logo-white.svg",
} satisfies Record<SocialProviderLogoName, string>;

export function SocialProviderLogo({
  provider,
  className,
  "data-testid": testId,
}: SocialProviderLogoProps) {
  return (
    <img
      alt=""
      aria-hidden="true"
      data-testid={testId}
      src={SOCIAL_PROVIDER_LOGO_SOURCES[provider]}
      className={cn("object-contain", className)}
    />
  );
}
