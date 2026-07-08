import { describe, expect, it } from "vitest";
import {
  buildWorkspaceUploadFormData,
  collectDroppedUploadFiles,
  getUploadRelativePath,
  getWorkspaceUploadLimitViolationForFiles,
  withUploadRelativePath,
} from "./workspace-upload";
import {
  WORKSPACE_UPLOAD_MAX_FILE_BYTES,
  WORKSPACE_UPLOAD_MAX_FILES,
  WORKSPACE_UPLOAD_MAX_TOTAL_BYTES,
} from "@liaoran/shared/files/workspace-upload";

function file(name: string): File {
  return new File(["content"], name, { type: "text/plain" });
}

describe("workspace upload helpers", () => {
  it("prefers explicit relative paths over browser file names", () => {
    const uploadFile = withUploadRelativePath(
      file("SKILL.md"),
      "skills/tdd/SKILL.md",
    );

    expect(getUploadRelativePath(uploadFile)).toBe("skills/tdd/SKILL.md");
  });

  it("falls back to webkitRelativePath for directory picker uploads", () => {
    const uploadFile = file("SKILL.md") as File & { webkitRelativePath?: string };
    Object.defineProperty(uploadFile, "webkitRelativePath", {
      value: "skills/review/SKILL.md",
    });

    expect(getUploadRelativePath(uploadFile)).toBe("skills/review/SKILL.md");
  });

  it("recursively collects dropped directory entries with relative paths", async () => {
    const dropped = await collectDroppedUploadFiles({
      items: [
        {
          kind: "file",
          webkitGetAsEntry: () =>
            directoryEntry("skills", [
              directoryEntry("tdd", [fileEntry("SKILL.md")]),
              fileEntry("review.md"),
            ]),
        },
      ],
      files: [],
    });

    expect(dropped.map(getUploadRelativePath)).toEqual([
      "skills/tdd/SKILL.md",
      "skills/review.md",
    ]);
  });

  it("builds manifest-based multipart data with file ids instead of parallel arrays", () => {
    const first = withUploadRelativePath(file("a.txt"), "folder/a.txt");
    const second = file("b.txt");
    const formData = buildWorkspaceUploadFormData({
      dir: "/workspace",
      files: [first, second],
      conflict: "skip",
    });

    expect(formData.get("dir")).toBe("/workspace");
    expect((formData.get("file:f0") as File).name).toBe("a.txt");
    expect((formData.get("file:f1") as File).name).toBe("b.txt");
    expect(formData.has("files")).toBe(false);
    expect(formData.has("relativePaths")).toBe(false);
    expect(JSON.parse(String(formData.get("manifest")))).toEqual({
      conflict: "skip",
      files: [
        { id: "f0", relativePath: "folder/a.txt" },
        { id: "f1", relativePath: "b.txt" },
      ],
    });
  });

  it("rejects selections above upload limits before building the request", () => {
    expect(
      getWorkspaceUploadLimitViolationForFiles(
        Array.from({ length: WORKSPACE_UPLOAD_MAX_FILES + 1 }, (_, index) =>
          fakeFile(`${index}.txt`, 1),
        ),
      ),
    ).toMatchObject({ code: "too_many_files" });

    expect(
      getWorkspaceUploadLimitViolationForFiles([
        fakeFile("large.bin", WORKSPACE_UPLOAD_MAX_FILE_BYTES + 1),
      ]),
    ).toMatchObject({ code: "file_too_large", name: "large.bin" });

    expect(
      getWorkspaceUploadLimitViolationForFiles(
        Array.from({ length: 5 }, (_, index) =>
          fakeFile(`${index}.bin`, WORKSPACE_UPLOAD_MAX_FILE_BYTES),
        ),
      ),
    ).toMatchObject({ code: "total_too_large" });
  });

  it("uses the plan file limit when provided", () => {
    const freePlanMaxFileBytes = 10 * 1024 * 1024;

    expect(
      getWorkspaceUploadLimitViolationForFiles(
        [fakeFile("Pencil-mac-arm64.dmg", freePlanMaxFileBytes + 1)],
        { maxFileBytes: freePlanMaxFileBytes },
      ),
    ).toMatchObject({
      code: "file_too_large",
      name: "Pencil-mac-arm64.dmg",
      max: freePlanMaxFileBytes,
    });
  });

  it("uses the plan total limit when provided", () => {
    const files = Array.from({ length: 5 }, (_, index) =>
      fakeFile(`${index}.bin`, WORKSPACE_UPLOAD_MAX_FILE_BYTES),
    );
    // The default 100 MB total cap rejects this selection…
    expect(
      getWorkspaceUploadLimitViolationForFiles(files),
    ).toMatchObject({
      code: "total_too_large",
      max: WORKSPACE_UPLOAD_MAX_TOTAL_BYTES,
    });
    // …but a plan with a larger total quota lets it through.
    expect(
      getWorkspaceUploadLimitViolationForFiles(files, {
        maxTotalBytes: 500 * 1024 * 1024,
      }),
    ).toBeNull();
  });
});

function fileEntry(name: string) {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file(resolve: (file: File) => void) {
      resolve(file(name));
    },
  };
}

function fakeFile(name: string, size: number): File {
  return { name, size } as File;
}

function directoryEntry(
  name: string,
  children: Array<
    ReturnType<typeof fileEntry> | ReturnType<typeof directoryEntry>
  >,
) {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let consumed = false;
      return {
        readEntries(resolve: (entries: typeof children) => void) {
          if (consumed) {
            resolve([]);
            return;
          }
          consumed = true;
          resolve(children);
        },
      };
    },
  };
}
