# Themes

Each `<name>.css` declares one theme as a `[data-theme="<name>"]`
selector and defines the same set of CSS variables. `tokens.css`
maps those variables into Tailwind's `@theme inline` namespace
so `bg-background`, `text-foreground`, etc. work everywhere.

The shared runtime registry in `packages/shared/src/theme.ts` imports
the mirrored web variable map from `packages/shared/src/web-theme-vars.ts`.
The CSS files are still the first-paint/fallback source for the browser,
and the shared map is what web runtime sync and mobile theme metadata
consume.

## Adding a new theme

1. Create `themes/<name>.css`:

   ```css
   [data-theme="<name>"] {
     --background: #...;
     --foreground: #...;
     /* ...all tokens from light.css... */
     color-scheme: light; /* or dark */
   }
   ```

2. Import it in `../globals.css` after the existing themes.

3. Refresh `packages/shared/src/web-theme-vars.ts` from the web CSS values.

4. Wire it into `APP_THEMES` in `packages/shared/src/theme.ts`, then add
   any platform-specific display icon in the web/mobile theme toggles.

That's it — no Tailwind config changes, no token-map changes.

## Variable contract

Every theme must define:

- shadcn structural variables listed at the top of `tokens.css`
- every semantic app variable mapped by `tokens.css`, including
  work status, priority, energy, recurrence, labels, due dates,
  diff/file-read views, terminal/tool surfaces, overlays, and
  preview surfaces

Missing one means the corresponding utility or inline style renders
with a browser fallback instead of the active named theme. The
`color-contract.test.ts` test guards this by scanning app code for
palette utilities, white/black utilities, raw color literals, missing
theme variables, and drift between CSS first-paint files and the shared
runtime variable map.
