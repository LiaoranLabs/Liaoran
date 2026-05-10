/**
 * SwitchableWorkspace — a mutable-pointer wrapper around any
 * `WorkspaceFsLike`.
 *
 * Why this exists: Think's `_runInferenceLoop` captures
 * `this.workspace` into the auto-registered file tools' closures
 * **before** `beforeTurn` fires. That means assigning a fresh
 * Workspace to `this.workspace` in `beforeTurn` (or in a tool's
 * execute body) is a no-op for the already-captured tool closures —
 * they keep calling the original. Mutating an existing pointer that
 * the closures hold is the only way to retarget mid-turn or even
 * pre-turn-after-construction.
 *
 * Surface mirrors `WorkspaceFsLike` (the documented cross-DO subset
 * of Workspace) plus `getWorkspaceInfo` for parity with the local
 * Workspace's debug surface. We deliberately do NOT mirror the full
 * Workspace class — features like `readFileStream` / `diff` aren't
 * exposed by Think's built-in tools and aren't worth adding until a
 * tool actually needs them.
 *
 * Cast it back into the `Workspace` slot via `as unknown as
 * Workspace`. The `Workspace` class declares private members the
 * proxy doesn't have, but Think only invokes the public FS surface
 * we expose here, so the cast is sound at runtime.
 */
import type { Workspace } from "@cloudflare/shell";

type WorkspaceFsLike = Pick<
  Workspace,
  | "readFile"
  | "readFileBytes"
  | "writeFile"
  | "writeFileBytes"
  | "appendFile"
  | "exists"
  | "stat"
  | "lstat"
  | "mkdir"
  | "readDir"
  | "rm"
  | "cp"
  | "mv"
  | "symlink"
  | "readlink"
  | "glob"
>;

export class SwitchableWorkspace {
  private current: WorkspaceFsLike;

  constructor(initial: WorkspaceFsLike) {
    this.current = initial;
  }

  /**
   * Retarget the proxy. All subsequent calls — including ones from
   * tool closures captured before this call — go to the new target.
   */
  switchTo(target: WorkspaceFsLike): void {
    this.current = target;
  }

  // ── FS forwarding ─────────────────────────────────────────

  readFile(path: string) {
    return this.current.readFile(path);
  }
  readFileBytes(path: string) {
    return this.current.readFileBytes(path);
  }
  writeFile(path: string, content: string, mimeType?: string) {
    return this.current.writeFile(path, content, mimeType);
  }
  writeFileBytes(
    path: string,
    data: Uint8Array | ArrayBuffer,
    mimeType?: string,
  ) {
    return this.current.writeFileBytes(path, data, mimeType);
  }
  appendFile(path: string, content: string, mimeType?: string) {
    return this.current.appendFile(path, content, mimeType);
  }
  exists(path: string) {
    return this.current.exists(path);
  }
  stat(path: string) {
    return this.current.stat(path);
  }
  lstat(path: string) {
    return this.current.lstat(path);
  }
  mkdir(path: string, opts?: { recursive?: boolean }) {
    return this.current.mkdir(path, opts);
  }
  readDir(dir?: string, opts?: { limit?: number; offset?: number }) {
    return this.current.readDir(dir, opts);
  }
  rm(path: string, opts?: { recursive?: boolean; force?: boolean }) {
    return this.current.rm(path, opts);
  }
  cp(src: string, dest: string, opts?: { recursive?: boolean }) {
    return this.current.cp(src, dest, opts);
  }
  mv(src: string, dest: string, opts?: { recursive?: boolean }) {
    return this.current.mv(src, dest, opts);
  }
  symlink(target: string, linkPath: string) {
    return this.current.symlink(target, linkPath);
  }
  readlink(path: string) {
    return this.current.readlink(path);
  }
  glob(pattern: string) {
    return this.current.glob(pattern);
  }
}
