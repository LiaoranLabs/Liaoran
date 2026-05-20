# Themes (mobile)

Single source of truth: `colors.ts`. Defines a `Theme` bundle per
name, with **every value that flips between light and dark** —
NativeWind CSS variables, hex colors for RN native props, and any
RN-native theme switches (`StatusBar.style`,
`DateTimePicker.themeVariant`, etc.).

## Reading the active theme

```tsx
import { useTheme } from "../styles/themes/use-theme-colors";

function MyComponent() {
  const theme = useTheme();
  return (
    <>
      <StatusBar style={theme.statusBarStyle} />
      <DateTimePicker themeVariant={theme.datePickerVariant} ... />
      <Icon color={theme.colors.mutedForeground} />
    </>
  );
}
```

For the common case where you only need hex colors:

```tsx
import { useThemeColors } from "../styles/themes/use-theme-colors";

function MyComponent() {
  const c = useThemeColors();   // shortcut for useTheme().colors
  return <Icon color={c.mutedForeground} />;
}
```

**Components never branch on `colorScheme === "light"`** — that's
the hook's job. If a value needs to flip by theme, add it to
`Theme` in `colors.ts` instead.

## Semantic status colors (priority / status / banners)

For colors that carry *meaning* (urgent / today / running / done /
banner background, etc.) read from `theme.status.<name>` — six
semantic buckets, each with `fg` / `bg` / `border`:

| bucket | used for |
|---|---|
| `danger`  | urgent priority, blocked, error, destructive banners |
| `warning` | today, high priority, in-progress, archive action |
| `success` | done, this-weekend, completed agent run, swipe-complete |
| `info`    | next, scheduled, sky/blue accents |
| `accent`  | weekend, waiting, violet/indigo accents |
| `neutral` | medium / low priority, no value, someday, reference |

Same palette in light + dark (tinted backgrounds stay readable on
both white and dark surfaces because they use alpha rather than a
solid swatch).

For module-level color tables (e.g. `PRIORITY_DISPLAY` outside any
function body) import the matching plain constant instead of going
through the hook:

```ts
import { STATUS_COLORS } from "../styles/themes/colors";

const PRIORITY = {
  urgent: { color: STATUS_COLORS.danger.fg, ... },
  high:   { color: STATUS_COLORS.warning.fg, ... },
};
```

## How it actually works

NativeWind utilities like `bg-background` compile to
`background-color: var(--background)`. RN has no document cascade,
so those CSS variables must be injected on a React Native node via
`vars({...})`. `app/_layout.tsx` reads the current scheme, picks
the matching `Theme` out of `themes`, and wraps the app in
`<GestureHandlerRootView style={[..., vars(theme.vars)]}>` so all
descendants resolve the right value.

RN native props (`lucide` `color`, `StatusBar.style`, etc.) can't
read CSS variables at all, so they read plain JS values out of
`theme.colors` / `theme.statusBarStyle` / `theme.datePickerVariant`.

`tailwind.config.js` references each token via `var(--xxx)` — no
hex values live there.

## Adding a new theme

1. Add a key to `themes` in `colors.ts` with the same shape as
   `light` / `dark` (vars, colors, statusBarStyle,
   datePickerVariant).
2. Extend `ThemeName` to include it.
3. Add a matching `<option>` to `OPTIONS` in
   `src/components/theme-toggle.tsx`.

Nothing in `tailwind.config.js`, `global.css`, or any component
needs to change.
