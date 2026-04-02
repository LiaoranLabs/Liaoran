import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  useAddCardMember,
  useCard,
  useDeleteCard,
  useRemoveCardMember,
  useUpdateCard,
} from "@/hooks/use-cards";
import { useComments, useCreateComment } from "@/hooks/use-comments";
import { useUsers } from "@/hooks/use-users";
import { useUiStore } from "@/stores/ui";
import { MessageSquare, Trash2, UserPlus, Users } from "lucide-react";
import { useState } from "react";

export function CardDetailModal() {
  const cardDetailId = useUiStore((s) => s.cardDetailId);
  const closeCardDetail = useUiStore((s) => s.closeCardDetail);
  const { data: card } = useCard(cardDetailId ?? "");
  const { data: comments = [] } = useComments(cardDetailId ?? "");
  const { data: allUsers = [] } = useUsers();
  const updateCard = useUpdateCard();
  const deleteCard = useDeleteCard();
  const createComment = useCreateComment();
  const addMember = useAddCardMember();
  const removeMember = useRemoveCardMember();

  const [description, setDescription] = useState("");
  const [editingDesc, setEditingDesc] = useState(false);
  const [commentText, setCommentText] = useState("");

  if (!card) {
    return (
      <Dialog open={!!cardDetailId} onOpenChange={() => closeCardDetail()}>
        <DialogContent>
          <p className="text-muted-foreground">Loading...</p>
        </DialogContent>
      </Dialog>
    );
  }

  const members = allUsers.filter((u) => card.memberIds.includes(u.id));
  const nonMembers = allUsers.filter((u) => !card.memberIds.includes(u.id));

  async function handleSaveDescription() {
    await updateCard.mutateAsync({
      cardId: card!.id,
      description: description || null,
    });
    setEditingDesc(false);
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim()) return;
    await createComment.mutateAsync({
      cardId: card!.id,
      text: commentText.trim(),
    });
    setCommentText("");
  }

  async function handleDelete() {
    await deleteCard.mutateAsync(card!.id);
    closeCardDetail();
  }

  return (
    <Dialog open={!!cardDetailId} onOpenChange={() => closeCardDetail()}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{card.name}</DialogTitle>
        </DialogHeader>

        {/* Description */}
        <div>
          <h3 className="mb-2 text-sm font-medium">Description</h3>
          {editingDesc ? (
            <div className="flex flex-col gap-2">
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add a description..."
                rows={4}
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={handleSaveDescription}>
                  Save
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditingDesc(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <p
              className="cursor-pointer rounded-md p-2 text-sm text-muted-foreground hover:bg-accent"
              onClick={() => {
                setDescription(card.description ?? "");
                setEditingDesc(true);
              }}
            >
              {card.description || "Click to add description..."}
            </p>
          )}
        </div>

        <Separator />

        {/* Members */}
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
            <Users className="h-4 w-4" />
            Members
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {members.map((user) => (
              <Badge
                key={user.id}
                variant="secondary"
                className="cursor-pointer"
                onClick={() =>
                  removeMember.mutate({
                    cardId: card!.id,
                    userId: user.id,
                  })
                }
              >
                {user.name} &times;
              </Badge>
            ))}
            {nonMembers.length > 0 && (
              <Select
                value=""
                onValueChange={(userId) => {
                  addMember.mutate({
                    cardId: card!.id,
                    userId,
                  });
                }}
              >
                <SelectTrigger className="h-8 w-[160px]">
                  <UserPlus className="h-3 w-3" />
                  <SelectValue placeholder="Add member" />
                </SelectTrigger>
                <SelectContent>
                  {nonMembers.map((user) => (
                    <SelectItem key={user.id} value={user.id}>
                      {user.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        <Separator />

        {/* Comments */}
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
            <MessageSquare className="h-4 w-4" />
            Comments
          </h3>
          <form onSubmit={handleAddComment} className="mb-4 flex gap-2">
            <Input
              placeholder="Write a comment..."
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={createComment.isPending}>
              Send
            </Button>
          </form>
          <ScrollArea className="max-h-60">
            <div className="space-y-3">
              {comments.map((comment) => {
                const author = allUsers.find((u) => u.id === comment.userId);
                return (
                  <div key={comment.id} className="flex gap-2">
                    <Avatar className="h-6 w-6">
                      <AvatarFallback className="text-xs">
                        {author?.name?.[0] ?? "?"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">
                          {author?.name ?? "Unknown"}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(comment.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-sm">{comment.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </div>

        <Separator />

        {/* Actions */}
        <div className="flex justify-end">
          <Button variant="destructive" size="sm" onClick={handleDelete}>
            <Trash2 className="mr-2 h-4 w-4" />
            Delete Card
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
