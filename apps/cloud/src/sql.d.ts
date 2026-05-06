// Wrangler's `rules` config bundles **/*.sql files as text imports.
declare module "*.sql" {
  const content: string;
  export default content;
}
