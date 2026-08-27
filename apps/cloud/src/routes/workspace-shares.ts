import { getAgentByName } from "agents";
import { Hono } from "hono";
import { attachmentDispositionFor } from "../lib/content-disposition";
import {
  parseByteRange,
  workspaceStreamForHandle,
} from "../lib/workspace-file-stream";
import { log } from "../lib/log";

const LOCATOR_PATTERN = /^[0-9a-f]{64}$/i;
const SHARE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHARE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const workspaceSharesRouter = new Hono<{ Bindings: Env }>();

function sharedHeaders(): Record<string, string> {
  return {
    "Cache-Control": "private, no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "Content-Security-Policy": "sandbox; default-src 'none'",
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
  return (
    handle.size === grant.fileSize &&
    handle.updatedAt === grant.fileUpdatedAt &&
    handle.revision === grant.fileRevision
  );
}

workspaceSharesRouter.on(
  ["GET", "HEAD"],
  "/:locator/:shareId/:secret",
  async (c) => {
    const locator = c.req.param("locator");
    const shareId = c.req.param("shareId");
    const secret = c.req.param("secret");
    if (
      !LOCATOR_PATTERN.test(locator) ||
      !SHARE_ID_PATTERN.test(shareId) ||
      !SHARE_SECRET_PATTERN.test(secret)
    ) {
      return notFound();
    }

    try {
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

      const etag = `"v1-${handle.revision}"`;
      const ifRange = c.req.header("If-Range");
      const range = parseByteRange(
        ifRange && ifRange !== etag ? null : c.req.header("Range"),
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

      const filename = grant.path.split("/").pop() || "file";
      const headers = {
        ...sharedHeaders(),
        "Accept-Ranges": "bytes",
        "Content-Disposition": attachmentDispositionFor(filename),
        "Content-Length": String(range ? range.length : handle.size),
        "Content-Type": "application/octet-stream",
        ETag: etag,
        ...(range
          ? {
              "Content-Range": `bytes ${range.offset}-${
                range.offset + range.length - 1
              }/${handle.size}`,
            }
          : {}),
      };
      if (c.req.method === "HEAD") {
        const [currentGrant, currentHandle] = await Promise.all([
          userData.resolveWorkspaceFileShare({ id: shareId, secret }),
          workspace.shareableFileHandle(grant.path).catch(() => null),
        ]);
        if (
          !currentGrant ||
          !currentHandle ||
          !sameFile(currentGrant, currentHandle)
        ) {
          return notFound();
        }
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
      const [currentGrant, currentHandle] = await Promise.all([
        userData.resolveWorkspaceFileShare({ id: shareId, secret }),
        workspace.shareableFileHandle(grant.path).catch(() => null),
      ]);
      if (
        !currentGrant ||
        !currentHandle ||
        !sameFile(currentGrant, currentHandle)
      ) {
        await stream.cancel().catch(() => undefined);
        return notFound();
      }
      return new Response(stream, {
        status: range ? 206 : 200,
        headers,
      });
    } catch (error) {
      log.warn("workspace-share", "shared file request failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return new Response(null, { status: 500, headers: sharedHeaders() });
    }
  },
);
