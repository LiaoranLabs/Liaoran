import appleIconSvg from "@liaoran/shared/assets/stores/apple.svg?raw";
import googlePlayIconSvg from "@liaoran/shared/assets/stores/google-play.svg?raw";
import discordIconSvg from "@liaoran/shared/assets/community/discord.svg?raw";
import githubIconSvg from "@liaoran/shared/assets/community/github.svg?raw";
import xIconSvg from "@liaoran/shared/assets/community/x.svg?raw";
import { cn } from "@/lib/utils";

type BrandIconProps = {
  className?: string;
};

const COMMUNITY_ICON_SOURCES = {
  x: xIconSvg,
  discord: discordIconSvg,
  github: githubIconSvg,
  apple: appleIconSvg,
  googlePlay: googlePlayIconSvg,
} as const;

function CommunityBrandIcon({
  className,
  svg,
}: BrandIconProps & {
  svg: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 text-current [&_svg]:block [&_svg]:size-full",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function XBrandIcon(props: BrandIconProps) {
  return <CommunityBrandIcon svg={COMMUNITY_ICON_SOURCES.x} {...props} />;
}

export function DiscordBrandIcon(props: BrandIconProps) {
  return <CommunityBrandIcon svg={COMMUNITY_ICON_SOURCES.discord} {...props} />;
}

export function GitHubBrandIcon(props: BrandIconProps) {
  return <CommunityBrandIcon svg={COMMUNITY_ICON_SOURCES.github} {...props} />;
}

export function AppleBrandIcon(props: BrandIconProps) {
  return <CommunityBrandIcon svg={COMMUNITY_ICON_SOURCES.apple} {...props} />;
}

export function GooglePlayBrandIcon(props: BrandIconProps) {
  return (
    <CommunityBrandIcon svg={COMMUNITY_ICON_SOURCES.googlePlay} {...props} />
  );
}
