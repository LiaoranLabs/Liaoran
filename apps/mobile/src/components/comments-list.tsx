import type { CommentWithAuthor } from "@liaoran/shared";
import { eq } from "@tanstack/db";
import { useLiveQuery } from "@tanstack/react-db";
import { useEffect } from "react";
import { Text, View } from "react-native";
import {
  commentsCollection,
  loadCommentsForTask,
} from "../collections/comments";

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
  // Hydrate the collection on mount — comments are lazy-loaded per task
  // because the server has no "list every comment for this user" endpoint.
  useEffect(() => {
    void loadCommentsForTask(taskId);
  }, [taskId]);

  const { data: comments } = useLiveQuery((q) =>
    q.from({ c: commentsCollection }).where(({ c }) => eq(c.taskId, taskId)),
  );

  if (!comments || comments.length === 0) {
    return (
      <View className="px-4 py-3">
        <Text className="text-muted-foreground text-sm">
          No comments yet. (Compose lands in a later phase.)
        </Text>
      </View>
    );
  }

  return (
    <View>
      {comments.map((c: CommentWithAuthor) => (
        <View key={c.id} className="px-4 py-3 border-b border-border">
          <View className="flex-row items-baseline gap-2 mb-1">
            <Text className="text-foreground text-sm font-medium">
              {c.author?.name ?? "Unknown"}
            </Text>
            <Text className="text-muted-foreground text-xs">
              {timeAgo(new Date(c.createdAt))}
            </Text>
          </View>
          <Text className="text-foreground text-sm leading-5">{c.text}</Text>
        </View>
      ))}
    </View>
  );
}
