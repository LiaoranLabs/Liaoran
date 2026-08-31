import { getAgentByName } from "agents";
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
  sameWorkspaceFileVersion,
  verifyWorkspaceFileShareSecret,
} from "../services/workspace-file-share";

export const workspaceSharesRouter = new Hono<{ Bindings: Env }>();

const PASSIVE_SHARE_CSP = "frame-ancestors 'none'";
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

function notFound(): Response {
  return new Response(null, { status: 404, headers: sharedHeaders() });
}

function sameFile(
  grant: {
    fileRevision: string;
    fileSize: number;
    fileUpdatedAt: number;
  },
  handle: {
    revision: string;
    size: number;
    updatedAt: number;
  },
): boolean {
  return sameWorkspaceFileVersion(
    {
      size: grant.fileSize,
      updatedAt: grant.fileUpdatedAt,
      revision: grant.fileRevision,
    },
    handle,
  );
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
        return notFound();
      }

      let id: DurableObjectId;
      try {
        id = c.env.UserData.idFromString(locator);
      } catch {
        return notFound();
      }
      const userData = c.env.UserData.get(id);
      const grant = await userData.resolveWorkspaceFileShare({
        id: shareId,
        secret,
      });
      if (!grant) return notFound();

      const workspace = await getAgentByName(
        c.env.UserWorkspace,
        grant.ownerUserId,
      );
      const handle = await workspace
        .shareableFileHandle(grant.path)
        .catch(() => null);
      if (!handle || !sameFile(grant, handle)) return notFound();

      const etag = `"workspace-share-${handle.revision}"`;
      const { headers: previewHeaders, html: htmlPreview } =
        workspaceSharePreviewHeaders(grant.path, handle.mimeType, handle.size);
      const ifRange = c.req.header("If-Range");
      const range = parseByteRange(
        htmlPreview || (ifRange && ifRange !== etag)
          ? null
          : c.req.header("Range"),
        handle.size,
      );
      if (range === "unsatisfiable") {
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
        ETag: etag,
        ...(range
          ? {
              "Content-Range": `bytes ${range.offset}-${
                range.offset + range.length - 1
              }/${handle.size}`,
            }
          : {}),
      };
      const stillValid = async (): Promise<boolean> => {
        const [currentGrant, currentHandle] = await Promise.all([
          userData.resolveWorkspaceFileShare({ id: shareId, secret }),
          workspace.shareableFileHandle(grant.path).catch(() => null),
        ]);
        return Boolean(
          currentGrant &&
            currentHandle &&
            sameFile(currentGrant, currentHandle),
        );
      };
      if (c.req.method === "HEAD") {
        if (!(await stillValid())) return notFound();
        return new Response(null, { status: range ? 206 : 200, headers });
      }

      const stream = await workspaceStreamForHandle(
        c.env.liaoran_artifacts,
        workspace,
        grant.path,
        handle,
        range ?? undefined,
      );
      if (!stream) return notFound();
      if (!(await stillValid())) {
        await stream.cancel().catch(() => undefined);
        return notFound();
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
