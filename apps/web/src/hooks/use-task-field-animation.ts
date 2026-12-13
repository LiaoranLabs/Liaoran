import { useEffect, useRef } from "react";

function tint(color: string, percent: number) {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export function useTaskFieldAnimation<T extends HTMLElement>(
  value: string | null,
  { enabled = true, color = "var(--primary)" } = {},
) {
  const ref = useRef<T>(null);
  const previous = useRef(value);

  useEffect(() => {
    const changed = previous.current !== value;
    previous.current = value;
    const element = ref.current;
    if (!changed || !element || !enabled) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const pop = reducedMotion ? "none" : "scale(1.04)";

    const animation = element.animate?.(
      [
        {
          offset: 0,
          transform: "none",
          boxShadow: `0 0 0 0 ${tint(color, 60)}, 0 0 0 0 ${tint(color, 0)}`,
          easing: "ease-out",
        },
        {
          offset: 0.3,
          transform: pop,
          boxShadow: `0 0 0 2px ${tint(color, 45)}, 0 0 10px 2px ${tint(color, 45)}`,
          easing: "ease-in-out",
        },
        {
          offset: 1,
          transform: "none",
          boxShadow: `0 0 0 6px ${tint(color, 0)}, 0 0 16px 6px ${tint(color, 0)}`,
        },
      ],
      { duration: 700 },
    );
    return () => animation?.cancel();
  }, [color, enabled, value]);

  return ref;
}
