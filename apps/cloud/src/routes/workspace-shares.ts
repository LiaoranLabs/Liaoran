import { getAgentByName } from "agents";
import { getPreferredLocale, type Locale } from "@liaoran/shared/locales";
import { Hono } from "hono";
import {
  parseByteRange,
  workspaceStreamForHandle,
} from "../lib/workspace-file-stream";
import { hardenWorkspaceShareHtml } from "../lib/workspace-share-html";
import { workspaceSharePreviewHeaders } from "../lib/workspace-share-preview";
import { log } from "../lib/log";
import {
  requireWorkspaceFileShareSigningKey,
  verifyWorkspaceFileShareSecret,
} from "../services/workspace-file-share";

export const workspaceSharesRouter = new Hono<{ Bindings: Env }>();

const PASSIVE_SHARE_CSP = "frame-ancestors 'none'";
const NOT_FOUND_CSP =
  "default-src 'none'; script-src 'none'; object-src 'none'; " +
  "style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'";
const HTML_PREVIEW_CSP =
  "sandbox; default-src 'none'; script-src 'none'; object-src 'none'; " +
  "frame-src 'none'; connect-src 'none'; " +
  "style-src 'unsafe-inline'; img-src data:; font-src data:; " +
  "media-src data:; base-uri 'none'; form-action 'none'; " +
  "frame-ancestors 'none'";

function sharedHeaders(htmlPreview = false): Record<string, string> {
  return {
    "Cache-Control": "private, no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "Content-Security-Policy": htmlPreview
      ? HTML_PREVIEW_CSP
      : PASSIVE_SHARE_CSP,
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  };
}

const NOT_FOUND_COPY: Record<
  Locale,
  { brand: string; title: string; description: string }
> = {
  en: {
    brand: "Liaoran",
    title: "This shared file is unavailable",
    description:
      "The link may be invalid, or the owner may have stopped sharing the file.",
  },
  "zh-CN": {
    brand: "了然",
    title: "分享内容不可用",
    description: "链接可能无效，或分享者已停止分享此文件。",
  },
};

function notFoundPage(locale: Locale): string {
  const copy = NOT_FOUND_COPY[locale];
  return `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" type="image/svg+xml" href="/logo.svg">
  <title>404 · ${copy.brand}</title>
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    * { box-sizing: border-box; }
    body { min-height: 100vh; margin: 0; display: grid; place-items: center; padding: 24px; background: #f7f7f5; color: #18181b; }
    main { width: min(100%, 440px); text-align: center; }
    .brand { display: inline-flex; align-items: center; gap: 8px; color: #52525b; font-size: 14px; font-weight: 600; }
    .mark { width: 24px; height: 24px; display: block; }
    .code { margin: 48px 0 10px; color: #a1a1aa; font-size: 13px; font-weight: 700; letter-spacing: .18em; }
    h1 { margin: 0; font-size: clamp(24px, 6vw, 32px); line-height: 1.2; letter-spacing: -.025em; }
    .description { margin: 14px auto 0; max-width: 360px; color: #71717a; font-size: 15px; line-height: 1.65; }
    @media (prefers-color-scheme: dark) {
      body { background: #101011; color: #f4f4f5; }
      .brand, .description { color: #a1a1aa; }
      .code { color: #71717a; }
    }
  </style>
</head>
<body>
  <main>
    <div class="brand"><img class="mark" src="/logo.svg" alt="">${copy.brand}</div>
    <p class="code">404</p>
    <h1>${copy.title}</h1>
    <p class="description">${copy.description}</p>
  </main>
</body>
</html>`;
}

function notFound(request: Request): Response {
  const locale = getPreferredLocale(request.headers.get("Accept-Language"));
  const page = notFoundPage(locale);
  return new Response(request.method === "HEAD" ? null : page, {
    status: 404,
    headers: {
      ...sharedHeaders(),
      "Content-Language": locale,
      "Content-Length": String(new TextEncoder().encode(page).byteLength),
      "Content-Security-Policy": NOT_FOUND_CSP,
      "Content-Type": "text/html; charset=utf-8",
      Vary: "Accept-Language",
    },
  });
}

workspaceSharesRouter.on(
  ["GET", "HEAD"],
  "/:locator/:shareId/:secret",
  async (c) => {
    const locator = c.req.param("locator");
    const shareId = c.req.param("shareId");
    const secret = c.req.param("secret");

    try {
      const signingKey = requireWorkspaceFileShareSigningKey(c.env);
      if (
        !(await verifyWorkspaceFileShareSecret(
          signingKey,
          locator,
          shareId,
          secret,
        ))
      ) {
        return notFound(c.req.raw);
      }

      let id: DurableObjectId;
      try {
        id = c.env.UserData.idFromString(locator);
      } catch {
        return notFound(c.req.raw);
      }
      const userData = c.env.UserData.get(id);
      const grant = await userData.resolveWorkspaceFileShare({
        id: shareId,
        secret,
      });
      if (!grant) return notFound(c.req.raw);

      const workspace = await getAgentByName(
        c.env.UserWorkspace,
        grant.ownerUserId,
      );
      const revokeMissingShare = async (): Promise<void> => {
        try {
          await userData.revokeWorkspaceFileShare({
            ownerUserId: grant.ownerUserId,
            id: shareId,
          });
        } catch (error) {
          log.warn("workspace-share", "stale grant cleanup failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      };
      const stat = await workspace.lstat(grant.path);
      if (!stat || stat.type !== "file") {
        await revokeMissingShare();
        return notFound(c.req.raw);
      }
      const handle = await workspace.fileHandle(grant.path);
      if (!handle) {
        const currentStat = await workspace.lstat(grant.path);
        if (!currentStat || currentStat.type !== "file") {
          await revokeMissingShare();
          return notFound(c.req.raw);
        }
        throw new Error("Workspace file handle unavailable");
      }

      const { headers: previewHeaders, html: htmlPreview } =
        workspaceSharePreviewHeaders(grant.path, handle.mimeType, handle.size);
      const range = parseByteRange(
        htmlPreview || c.req.header("If-Range")
          ? null
          : c.req.header("Range"),
        handle.size,
      );
      const grantStillActive = async (): Promise<boolean> => {
        const currentGrant = await userData.resolveWorkspaceFileShare({
          id: shareId,
          secret,
        });
        return Boolean(
          currentGrant &&
          currentGrant.ownerUserId === grant.ownerUserId &&
          currentGrant.path === grant.path,
        );
      };
      const currentPathState = async (): Promise<
        "current" | "missing" | "changed"
      > => {
        const currentStat = await workspace.lstat(grant.path);
        if (!currentStat || currentStat.type !== "file") return "missing";
        return (currentStat.size ?? 0) === handle.size &&
          currentStat.updatedAt === handle.updatedAt
          ? "current"
          : "changed";
      };
      const changedDuringRequest = (): Response =>
        new Response(null, { status: 409, headers: sharedHeaders() });
      if (range === "unsatisfiable") {
        const pathState = await currentPathState();
        if (pathState === "missing") {
          await revokeMissingShare();
          return notFound(c.req.raw);
        }
        if (pathState === "changed") return changedDuringRequest();
        if (!(await grantStillActive())) return notFound(c.req.raw);
        return new Response(null, {
          status: 416,
          headers: {
            ...sharedHeaders(),
            "Content-Range": `bytes */${handle.size}`,
          },
        });
      }

      const headers = {
        ...sharedHeaders(htmlPreview),
        "Accept-Ranges": htmlPreview ? "none" : "bytes",
        ...(htmlPreview
          ? {}
          : {
              "Content-Length": String(range ? range.length : handle.size),
            }),
        ...previewHeaders,
        ...(range
          ? {
              "Content-Range": `bytes ${range.offset}-${
                range.offset + range.length - 1
              }/${handle.size}`,
            }
          : {}),
      };
      if (c.req.method === "HEAD") {
        const pathState = await currentPathState();
        if (pathState === "missing") {
          await revokeMissingShare();
          return notFound(c.req.raw);
        }
        if (pathState === "changed") return changedDuringRequest();
        if (!(await grantStillActive())) return notFound(c.req.raw);
        return new Response(null, { status: range ? 206 : 200, headers });
      }

      const stream = await workspaceStreamForHandle(
        c.env.liaoran_artifacts,
        workspace,
        grant.path,
        handle,
        range ?? undefined,
      );
      if (!stream) {
        const currentStat = await workspace.lstat(grant.path);
        if (!currentStat || currentStat.type !== "file") {
          await revokeMissingShare();
          return notFound(c.req.raw);
        }
        throw new Error("Workspace file stream unavailable");
      }
      let pathState: Awaited<ReturnType<typeof currentPathState>>;
      try {
        pathState = await currentPathState();
      } catch (error) {
        await stream.cancel().catch(() => undefined);
        throw error;
      }
      if (pathState === "missing") {
        await stream.cancel().catch(() => undefined);
        await revokeMissingShare();
        return notFound(c.req.raw);
      }
      if (pathState === "changed") {
        await stream.cancel().catch(() => undefined);
        return changedDuringRequest();
      }
      let activeBeforeResponse: boolean;
      try {
        activeBeforeResponse = await grantStillActive();
      } catch (error) {
        await stream.cancel().catch(() => undefined);
        throw error;
      }
      if (!activeBeforeResponse) {
        await stream.cancel().catch(() => undefined);
        return notFound(c.req.raw);
      }
      const response = new Response(stream, {
        status: range ? 206 : 200,
        headers,
      });
      return htmlPreview ? hardenWorkspaceShareHtml(response) : response;
    } catch (error) {
      log.warn("workspace-share", "shared file request failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return new Response(null, { status: 500, headers: sharedHeaders() });
    }
  },
);

workspaceSharesRouter.on(["GET", "HEAD"], "*", (c) => notFound(c.req.raw));
