import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useCreateCard, useUpdateCard } from "@/hooks/use-cards";
import { useCreateComment } from "@/hooks/use-comments";
import { useCreateList, useLists } from "@/hooks/use-lists";
import { useUiStore } from "@/stores/ui";
import { POSITION_GAP } from "@liaoran/shared";
import type { Card } from "@liaoran/shared";
import { Bot, Send } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";

export function NewChatDialog() {
  const { boardId } = useParams();
  const pendingChat = useUiStore((s) => s.pendingChat);
  const closeNewChat = useUiStore((s) => s.closeNewChat);
  const openCardDetail = useUiStore((s) => s.openCardDetail);
  const queryClient = useQueryClient();
  const { data: lists = [] } = useLists(boardId ?? "");
  const createList = useCreateList();
  const createCard = useCreateCard();
  const updateCard = useUpdateCard();
  const createComment = useCreateComment();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  async function handleSend() {
    if (!message.trim() || !pendingChat || !boardId) return;
    setSending(true);

    try {
      // Find or create chat list
      let chatList = lists.find((l) => l.kind === "chat");
      if (!chatList) {
        const lastPosition = lists.length > 0 ? lists[lists.length - 1].position : 0;
        chatList = await createList.mutateAsync({
          boardId,
          name: "Chat",
          position: lastPosition + POSITION_GAP,
          kind: "chat",
        });
      }

      // Create card
      const chatCards = queryClient.getQueryData<Card[]>(["cards", { listId: chatList.id }]) ?? [];
      const lastCardPosition = chatCards.length > 0 ? chatCards[chatCards.length - 1].position : 0;

      const card = await createCard.mutateAsync({
        listId: chatList.id,
        name: `Chat with ${pendingChat.agentName}`,
        position: lastCardPosition + POSITION_GAP,
      });

      // Set assignee and status
      await updateCard.mutateAsync({
        cardId: card.id,
        assigneeId: pendingChat.agentId,
        status: "discussion",
      });

      // Post first comment
      await createComment.mutateAsync({
        cardId: card.id,
        text: message.trim(),
      });

      // Open card detail and close dialog
      setMessage("");
      closeNewChat();
      openCardDetail(card.id);
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={!!pendingChat} onOpenChange={(open) => { if (!open) { closeNewChat(); setMessage(""); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" />
            Chat with {pendingChat?.agentName}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Textarea
            placeholder="Type your message..."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            autoFocus
            rows={3}
          />
          <div className="flex justify-end">
            <Button
              onClick={handleSend}
              disabled={!message.trim() || sending}
              size="sm"
            >
              <Send className="mr-2 h-4 w-4" />
              Send
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
