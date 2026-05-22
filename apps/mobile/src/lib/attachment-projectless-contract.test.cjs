const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile capture uploads staged attachments without requiring a project", () => {
  const source = readFileSync(resolve(mobileRoot, "app/capture.tsx"), "utf8");

  assert.doesNotMatch(source, /Needs a project/);
  assert.doesNotMatch(source, /capturedProjectId/);
  assert.doesNotMatch(
    source,
    /capturedAttachments\.length > 0 && capturedProjectId/,
  );
  assert.match(source, /capturedAttachments\.length > 0/);
  assert.match(source, /<AttachmentPickerButton/);
  assert.match(source, /extraChips=\{\s*<AttachmentPickerButton/);
  assert.match(source, /splitLabelContextRow/);
  assert.ok(
    source.indexOf("<TaskMetaRows") < source.indexOf("<AttachmentPickerButton"),
  );
});

test("mobile task detail supports projectless attachment upload and in-app open", () => {
  const source = readFileSync(
    resolve(mobileRoot, "src/components/task-attachments-section.tsx"),
    "utf8",
  );
  const hook = readFileSync(
    resolve(mobileRoot, "src/lib/use-task-attachments.ts"),
    "utf8",
  );

  assert.doesNotMatch(source, /Needs a project/);
  assert.doesNotMatch(source, /if \(sorted\.length === 0 && !hasProject\)/);
  assert.doesNotMatch(source, /hasProject \?/);
  assert.match(source, /pathname: "\/workspace\/file"/);
  assert.match(source, /export function TaskAttachmentPickerChip/);
  assert.match(hook, /export function useDeleteTaskAttachment/);
  assert.match(hook, /\/tasks\/\$\{taskId\}\/attachments\/\$\{encodeURIComponent\(attachmentId\)\}/);
  assert.match(source, /useDeleteTaskAttachment/);
  assert.match(source, /deleteAttachment\.mutate/);
});

test("mobile attach action uses the task chip visual treatment", () => {
  const picker = readFileSync(
    resolve(mobileRoot, "src/components/attachment-pickers.tsx"),
    "utf8",
  );
  const metaRows = readFileSync(
    resolve(mobileRoot, "src/components/task-meta-rows.tsx"),
    "utf8",
  );

  assert.match(picker, /rounded-full border border-border bg-card/);
  assert.doesNotMatch(picker, /rounded-md border border-border/);
  assert.match(metaRows, /extraChips\?: ReactNode/);
  assert.match(metaRows, /splitLabelContextRow && extraChips/);
  assert.match(metaRows, /!splitLabelContextRow && extraChips/);
  assert.ok(
    metaRows.indexOf("splitLabelContextRow && extraChips") <
      metaRows.lastIndexOf("{priorityEnergyChips}"),
  );
});
