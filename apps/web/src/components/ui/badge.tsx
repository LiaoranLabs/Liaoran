import { useRender } from "@base-ui-components/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { asChildToRender } from "@/lib/as-child";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-[510] whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "bg-[rgba(255,255,255,0.05)] text-secondary-foreground border-[rgba(255,255,255,0.05)] [a&]:hover:bg-[rgba(255,255,255,0.08)]",
        destructive:
          "bg-destructive text-white focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive/90",
        outline:
          "border-[rgba(255,255,255,0.08)] text-[#d0d6e0] [a&]:hover:bg-[rgba(255,255,255,0.05)] [a&]:hover:text-[#f7f8f8]",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

type BadgeProps = React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean;
    render?: useRender.RenderProp;
  };

function Badge({
  className,
  variant = "default",
  asChild = false,
  render,
  children,
  ...props
}: BadgeProps) {
  const renderProp = render ?? asChildToRender(asChild, children);
  return useRender({
    render: renderProp,
    props: {
      "data-slot": "badge",
      "data-variant": variant,
      className: cn(badgeVariants({ variant }), className),
      children: asChild ? undefined : children,
      ...props,
    },
    defaultTagName: "span",
  });
}

export { Badge, badgeVariants };
