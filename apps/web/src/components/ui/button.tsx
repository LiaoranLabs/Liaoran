import { useRender } from "@base-ui-components/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { asChildToRender } from "@/lib/as-child";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-[6px] text-sm font-[510] whitespace-nowrap transition-all outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-[#828fff]",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20",
        outline:
          "border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] text-[#e2e4e7] hover:bg-[rgba(255,255,255,0.05)]",
        secondary:
          "bg-[rgba(255,255,255,0.04)] text-[#d0d6e0] hover:bg-[rgba(255,255,255,0.07)]",
        ghost:
          "text-[#d0d6e0] hover:bg-[rgba(255,255,255,0.05)] hover:text-[#f7f8f8]",
        link: "text-[#7170ff] underline-offset-4 hover:underline hover:text-[#828fff]",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-[4px] px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-[6px] px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-[6px] px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-xs": "size-7 rounded-[4px] [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    render?: useRender.RenderProp;
  };

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  render,
  children,
  ...props
}: ButtonProps) {
  const renderProp = render ?? asChildToRender(asChild, children);
  return useRender({
    render: renderProp,
    props: {
      "data-slot": "button",
      "data-variant": variant,
      "data-size": size,
      className: cn(buttonVariants({ variant, size, className })),
      children: asChild ? undefined : children,
      ...props,
    },
    defaultTagName: "button",
  });
}

export { Button, buttonVariants };
