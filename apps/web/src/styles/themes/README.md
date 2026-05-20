# Themes

Each `<name>.css` declares one theme as a class selector
(`:root` for the default light theme, `.dark`, `.high-contrast`,
etc.) and defines the same set of CSS variables. `tokens.css`
maps those variables into Tailwind's `@theme inline` namespace
so `bg-background`, `text-foreground`, etc. work everywhere.

## Adding a new theme

1. Create `themes/<name>.css`:

   ```css
   .<name> {
     --background: #...;
     --foreground: #...;
     /* ...all tokens from light.css... */
     color-scheme: light; /* or dark */
   }
   ```

2. Import it in `../globals.css` after the existing themes.

3. Wire it into `next-themes`'s `ThemeProvider` themes list
   (see `apps/web/src/main.tsx`).

That's it — no Tailwind config changes, no token-map changes.

## Variable contract

Every theme must define the variables listed in `tokens.css`.
Missing one means `bg-X` / `text-X` for that token renders
transparent. The token list mirrors shadcn's standard set
plus our `input`/`ring` for form focus styling.
