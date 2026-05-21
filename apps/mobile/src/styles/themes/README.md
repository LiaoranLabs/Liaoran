# Themes (Mobile)

The theme registry lives in `packages/shared/src/theme.ts`. The web
theme variable contract is mirrored in `packages/shared/src/web-theme-vars.ts`
and mobile imports the registry through `src/styles/themes/colors.ts`.
React Native cannot render web-only values such as `oklch()` and
`color-mix()`, so mobile injects the RN-safe adapter with
`vars(theme.nativeVars)` in `app/_layout.tsx`.

Use NativeWind semantic classes by default, matching the web style:
`bg-background`, `text-foreground`, `border-border`, `bg-status-next`,
`text-priority-urgent`, `bg-recurrence`, etc. Mobile injects the active
theme once at the root, so components should not read a theme object for
ordinary view/text/icon colors.

Use semantic tokens for app meaning:

- `TASK_STATUS_CLASSES.next`, `TASK_STATUS_CLASSES.blocked`, etc.
- `PRIORITY_CLASSES.urgent`, `ENERGY_CLASSES.high`
- `TONE_CLASSES.warning`, `text-terminal-command`, `bg-recurrence`

Components should not branch on the selected palette. Add a named
semantic value to the shared contract instead, then read it through
the static class maps or a NativeWind utility backed by `tailwind.config.js`.

To add a theme, update the web CSS theme, refresh the shared web
variable artifact, then add the native adapter values and display icon
in the web/mobile theme toggles if needed.
