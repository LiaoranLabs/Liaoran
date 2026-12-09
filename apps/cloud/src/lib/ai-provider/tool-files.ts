import type {
  LanguageModelV4FilePart,
  LanguageModelV4Message,
  LanguageModelV4Middleware,
} from "@ai-sdk/provider";
import { log } from "../log.ts";

function moveToolFiles(
  message: LanguageModelV4Message,
  modelId: string,
): LanguageModelV4Message[] {
  if (message.role !== "tool") return [message];
  const files: LanguageModelV4FilePart[] = [];
  const content = message.content.map((part) => {
    if (part.type !== "tool-result" || part.output.type !== "content")
      return part;
    const lines: string[] = [];
    for (const item of part.output.value) {
      if (item.type === "text") lines.push(item.text);
      if (item.type !== "file") continue;
      files.push(item);
      lines.push(
        `${item.filename ?? item.mediaType} is attached in the next message.`,
      );
    }
    return {
      ...part,
      output: { type: "text" as const, value: lines.join("\n") },
    };
  });
  const tool = { ...message, content };
  if (!files.length) return [tool];
  log.info("ai", "files sent to model", {
    model: modelId,
    files: files.map((file) => file.mediaType),
  });
  return [
    tool,
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "[Attached automatically from the tool results above]",
        },
        ...files,
      ],
    },
  ];
}

export const toolFilesMiddleware: LanguageModelV4Middleware = {
  specificationVersion: "v4",
  transformParams: async ({ params, model }) => ({
    ...params,
    prompt: params.prompt.flatMap((message) =>
      moveToolFiles(message, model.modelId),
    ),
  }),
};
