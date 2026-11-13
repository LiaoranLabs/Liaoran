import {
  ACCOUNT_DELETION_CONFIRMATION,
  AGREEMENT_DOCUMENT_LABEL_KEYS,
  legalDocumentPath,
  type LegalDocument,
  PRIVACY_POLICY_VERSION,
  STORE_SUBSCRIPTION_URLS,
} from "@liaoran/shared";
import {
  getPreferredLocale,
  localeLabels,
  translate,
  type TranslationKey,
} from "@liaoran/shared/locales";
import { Hono } from "hono";
import {
  getRegistrationAgreement,
  readLegalConfig,
} from "../services/ai-consent";

function escapeLegalHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );
}

const legalDocuments = {
  privacy: {
    title: AGREEMENT_DOCUMENT_LABEL_KEYS.privacy,
    nav: "legal.privacy.nav",
    sections: [
      "legal.privacy.data",
      "legal.privacy.ai",
      "legal.privacy.providers",
      "legal.privacy.retention",
      "legal.privacy.choices",
      "legal.privacy.security",
      "legal.privacy.updates",
    ],
  },
  terms: {
    title: AGREEMENT_DOCUMENT_LABEL_KEYS.terms,
    nav: "legal.terms.nav",
    sections: [
      "legal.terms.use",
      "legal.terms.ai",
      "legal.terms.billing",
      "legal.terms.changes",
    ],
  },
  "delete-account": {
    title: "legal.delete.title",
    nav: "account.delete.title",
    sections: [],
  },
} as const satisfies Record<
  LegalDocument,
  { title: TranslationKey; nav: TranslationKey; sections: readonly string[] }
>;

const legalStyles = `
:root{--bg:#f7f7f5;--surface:#fff;--text:#1f2328;--muted:#5b6370;--border:#e6e5e0;--brand:#006cb8;--brand-soft:#e7f1fa;--danger:#c4321c;--danger-soft:#fdf1ee;--ok:#1a7f37;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#121315;--surface:#1a1c1f;--text:#e8e9eb;--muted:#9aa1ab;--border:#2b2e33;--brand:#5aaef0;--brand-soft:#15273a;--danger:#ff7a63;--danger-soft:#2a1714;--ok:#4ac26b}}
@font-face{font-family:Inter;src:url(/fonts/InterVariable.woff2) format("woff2");font-weight:100 900;font-display:swap}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.75 Inter,system-ui,-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--brand);text-underline-offset:3px}
.wrap{max-width:1080px;margin:0 auto;padding-left:20px;padding-right:20px}
.top{position:sticky;top:0;z-index:10;background:color-mix(in srgb,var(--bg) 85%,transparent);backdrop-filter:saturate(1.4) blur(12px);-webkit-backdrop-filter:saturate(1.4) blur(12px);border-bottom:1px solid var(--border)}
.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:12px;padding-bottom:12px}
.brand{display:flex;align-items:center;gap:10px;color:var(--text);text-decoration:none;font-weight:600;font-size:17px}
.brand img{width:28px;height:28px}
.lang{font-size:14px;line-height:1;padding:8px 14px;border:1px solid var(--border);border-radius:999px;color:var(--muted);text-decoration:none;background:var(--surface)}
.lang:hover{color:var(--text)}
.hero{padding-top:48px}
.eyebrow{margin:0;font-size:13px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--brand)}
h1{margin:8px 0 10px;font-size:clamp(30px,5vw,42px);line-height:1.15;letter-spacing:-.02em}
.meta{margin:0;color:var(--muted);font-size:14px}
.tabs{display:flex;gap:4px;margin-top:28px;padding:4px;width:fit-content;max-width:100%;overflow-x:auto;background:var(--surface);border:1px solid var(--border);border-radius:12px}
.tabs a{padding:8px 14px;border-radius:8px;color:var(--muted);text-decoration:none;font-size:14px;font-weight:500;white-space:nowrap}
.tabs a:hover{color:var(--text)}
.tabs a[aria-current=page]{background:var(--brand-soft);color:var(--brand)}
.layout{display:grid;gap:32px;padding-top:32px;padding-bottom:72px}
.toc{font-size:14px}
.toc p{margin:0 0 8px;font-weight:600}
.toc ol{list-style:none;margin:0;padding:0;border-left:1px solid var(--border)}
.toc a{display:block;padding:4px 0 4px 14px;margin-left:-1px;border-left:2px solid transparent;color:var(--muted);text-decoration:none;line-height:1.5}
.toc a:hover{color:var(--text);border-left-color:var(--brand)}
@media (min-width:960px){.layout.has-toc{grid-template-columns:220px minmax(0,1fr);gap:56px}.toc{position:sticky;top:96px;align-self:start}}
article{max-width:720px}
article h2{margin:40px 0 8px;font-size:20px;line-height:1.35;letter-spacing:-.01em;scroll-margin-top:96px}
article p{margin:0 0 16px}
article>p:first-child{font-size:18px;color:var(--muted)}
.callout{padding:16px 18px;border-radius:12px;background:var(--danger-soft);border:1px solid color-mix(in srgb,var(--danger) 28%,transparent)}
.callout p{margin:0}
.card{margin-top:20px;padding:22px;border:1px solid var(--border);border-radius:14px;background:var(--surface)}
.card h2{margin:0 0 6px;font-size:18px}
.card p{color:var(--muted)}
.pills{display:flex;flex-wrap:wrap;gap:8px}
.pill{display:inline-flex;padding:8px 14px;border:1px solid var(--border);border-radius:999px;color:var(--text);text-decoration:none;font-size:14px;background:var(--bg)}
.pill:hover{border-color:var(--brand);color:var(--brand)}
label{display:block;margin:4px 0 6px;font-weight:500}
input{width:100%;max-width:320px;font:inherit;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--text);letter-spacing:.08em}
input:focus{outline:2px solid var(--brand);outline-offset:1px}
button{display:block;margin-top:14px;font:inherit;font-weight:600;padding:10px 18px;border:0;border-radius:10px;background:var(--danger);color:#fff;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}
.status{margin:12px 0 0;font-size:14px}
.status:empty{display:none}
.status.ok{color:var(--ok)}
.status.err{color:var(--danger)}
footer{border-top:1px solid var(--border);color:var(--muted);font-size:13px}
footer .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 24px;padding-top:24px;padding-bottom:24px}
`;

export const legalRouter = new Hono<{ Bindings: Env }>();

legalRouter.get("/", (c) => {
  const url = new URL(c.req.url);
  return c.redirect(`/legal/privacy${url.search}`, 302);
});

legalRouter.get("/:document{privacy|terms|delete-account}", (c) => {
  const config = readLegalConfig(c.env);
  const locale = getPreferredLocale(
    c.req.query("locale") ?? c.req.header("accept-language"),
  );
  const alternateLocale = locale === "en" ? "zh-CN" : "en";
  const document = c.req.param("document") as LegalDocument;
  const e = escapeLegalHtml;
  const t = (key: TranslationKey) => e(translate(locale, key));
  const support = `<a href="mailto:${e(config.supportEmail)}">${e(config.supportEmail)}</a>`;
  const values: Record<string, string> = {
    operator: e(config.operator),
    support,
    providers: getRegistrationAgreement(c.env).providers.map(e).join(", "),
    privacyLink: `<a href="${legalDocumentPath("privacy", locale)}">${t(AGREEMENT_DOCUMENT_LABEL_KEYS.privacy)}</a>`,
    date: PRIVACY_POLICY_VERSION,
    appName: t("brand.displayName"),
  };
  const content = (key: TranslationKey) =>
    t(key).replace(
      /\{(\w+)\}/g,
      (placeholder, name: string) => values[name] ?? placeholder,
    );
  const paragraph = (key: TranslationKey) =>
    content(key)
      .split("\n\n")
      .map((text) => `<p>${text}</p>`)
      .join("");
  const nonce = crypto.randomUUID();
  const title = t(legalDocuments[document].title);
  const nav = Object.entries(legalDocuments)
    .map(
      ([path, labels]) =>
        `<a href="${legalDocumentPath(path as LegalDocument, locale)}"${path === document ? ' aria-current="page"' : ""}>${t(labels.nav)}</a>`,
    )
    .join("");
  const headings = legalDocuments[document].sections.map((section, index) => ({
    id: `s${index + 1}`,
    title: t(`${section}.title`),
    body: paragraph(`${section}.body`),
  }));
  const tocHtml = headings.length
    ? `<nav class="toc" aria-label="${t("legal.contents")}"><p>${t("legal.onThisPage")}</p><ol>${headings.map((section) => `<li><a href="#${section.id}">${section.title}</a></li>`).join("")}</ol></nav>`
    : "";
  const messages = JSON.stringify({
    submitted: translate(locale, "account.delete.accepted"),
    failed: translate(locale, "account.delete.failed"),
  }).replace(/</g, "\\u003c");
  const body =
    document === "delete-account"
      ? `<div class="callout">${paragraph("legal.delete.warning")}</div>
      <section class="card"><h2>${t("legal.delete.subscriptionsTitle")}</h2>${paragraph("legal.delete.subscriptionsBody")}<div class="pills"><a class="pill" href="${STORE_SUBSCRIPTION_URLS.apple}" target="_blank" rel="noreferrer">Apple</a><a class="pill" href="${STORE_SUBSCRIPTION_URLS.googlePlay}" target="_blank" rel="noreferrer">Google Play</a></div></section>
      <section class="card"><h2>${t("legal.delete.actionTitle")}</h2><p><a href="/login">${content("legal.delete.signIn")}</a></p>
      <form id="delete"><label for="confirmation">${t("account.delete.confirmation")}</label><input id="confirmation" required pattern="${ACCOUNT_DELETION_CONFIRMATION}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${ACCOUNT_DELETION_CONFIRMATION}"><button type="submit">${t("account.delete.action")}</button></form><p role="status" id="status" class="status"></p></section>
      <p style="margin-top:24px;color:var(--muted)">${content("legal.delete.support")}</p>
      <script nonce="${nonce}">const messages=${messages};document.getElementById('delete').addEventListener('submit',async function(event){event.preventDefault();const button=this.querySelector('button');const status=document.getElementById('status');button.disabled=true;status.className='status';status.textContent='';try{await fetch('/api/auth/access-token',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const response=await fetch('/api/account/deletion',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmation:document.getElementById('confirmation').value})});const result=await response.json();if(!response.ok)throw new Error(result.error||messages.failed);status.className='status ok';status.textContent=messages.submitted;this.hidden=true;}catch(error){status.className='status err';status.textContent=error.message;button.disabled=false;}});</script>`
      : paragraph(`legal.${document}.intro`) +
        headings
          .map(
            (section) =>
              `<h2 id="${section.id}">${section.title}</h2>${section.body}`,
          )
          .join("");
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  return c.html(`<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><link rel="icon" type="image/svg+xml" href="/logo.svg"><title>${title} · ${t("brand.displayName")}</title><style>${legalStyles}</style></head><body>
    <header class="top"><div class="wrap"><a class="brand" href="/"><img src="/logo.svg" alt="">${t("brand.displayName")}</a><a class="lang" href="?locale=${alternateLocale}" hreflang="${alternateLocale}">${e(localeLabels[alternateLocale])}</a></div></header>
    <main><div class="wrap hero"><p class="eyebrow">${t("legal.eyebrow")}</p><h1>${title}</h1><p class="meta">${content("legal.effectiveDate")}</p><nav class="tabs" aria-label="${t("legal.documents")}">${nav}</nav></div>
    <div class="wrap layout${tocHtml ? " has-toc" : ""}">${tocHtml}<article>${body}</article></div></main>
    <footer><div class="wrap"><span>© ${new Date().getUTCFullYear()} ${e(config.operator)}</span><span>${t("legal.contact")}: ${support}</span></div></footer>
    </body></html>`);
});
