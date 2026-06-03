import type { CommentWithAuthor } from "@liaoran/shared";
import { looksLikeMarkdown } from "@liaoran/shared/agent/markdown";
import { useComments } from "@liaoran/shared/hooks/use-comments";
import { Text, View } from "react-native";
import { MarkdownViewer } from "./markdown-viewer";

interface CommentsListProps {
  taskId: string;
}

function timeAgo(d: Date): string {
  const ms = Date.now() - d.getTime();
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  return d.toLocaleDateString();
}

export function CommentsList({ taskId }: CommentsListProps) {
  // useComments hydrates the collection on mount via the provider's
  // loaders.loadCommentsForTask (idempotent) and live-queries it
  // filtered by taskId.
  const { data: comments } = useComments(taskId);

  if (!comments || comments.length === 0) {
    return (
      <View className="px-4 py-3.5">
        <Text className="text-muted-foreground text-base">
          No comments yet. (Compose lands in a later phase.)
        </Text>
      </View>
    );
  }

  return (
    <View>
      {comments.map((c: CommentWithAuthor) => (
        <View key={c.id} className="px-4 py-3.5 border-b border-border">
          <View className="flex-row items-baseline gap-2 mb-1.5">
            <Text className="text-foreground text-base font-medium">
              {c.author?.name ?? "Unknown"}
            </Text>
            <Text className="text-muted-foreground text-sm">
              {timeAgo(new Date(c.createdAt))}
            </Text>
          </View>
          {looksLikeMarkdown(c.text) ? (
            <MarkdownViewer
              text={c.text}
              textClassName="text-foreground text-base leading-6"
            />
          ) : (
            <Text className="text-foreground text-base leading-6">{c.text}</Text>
          )}
        </View>
      ))}
    </View>
  );
}
