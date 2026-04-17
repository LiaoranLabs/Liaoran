import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { buildPendingChatCardTitle } from "./new-chat-dialog.helpers";
import { useCreateCard, useUpdateCard } from "@/hooks/use-cards";
import { useCreateComment } from "@/hooks/use-comments";
import { useCreateList, useLists } from "@/hooks/use-lists";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { POSITION_GAP } from "@liaoran/shared";
import type { Card } from "@liaoran/shared";
import { Bot, Send } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";

export function NewChatDialog() {
  const { boardId } = useParams();
  const { t } = useI18n();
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
    const firstMessage = message.trim();
    if (!firstMessage || !pendingChat || !boardId) return;
    setSending(true);

    try {
      let chatList = lists.find((l) => l.kind === "chat");
      if (!chatList) {
        const lastPosition = lists.length > 0 ? lists[lists.length - 1].position : 0;
        chatList = await createList.mutateAsync({
          boardId,
          name: t("board.chatListName"),
          position: lastPosition + POSITION_GAP,
          kind: "chat",
        });
      }

      const chatCards = queryClient.getQueryData<Card[]>(["cards", { listId: chatList.id }]) ?? [];
      const lastCardPosition = chatCards.length > 0 ? chatCards[chatCards.length - 1].position : 0;

      const card = await createCard.mutateAsync({
        listId: chatList.id,
        name: buildPendingChatCardTitle(pendingChat.agentName, firstMessage),
        position: lastCardPosition + POSITION_GAP,
      });

      await updateCard.mutateAsync({
        cardId: card.id,
        assigneeId: pendingChat.agentId,
        status: "discussion",
      });

      await createComment.mutateAsync({
        cardId: card.id,
        text: firstMessage,
      });

      setMessage("");
      closeNewChat();
      openCardDetail(card.id);
    } finally {
      setSending(false);
    }
  }

  const messagePlaceholderName = pendingChat?.agentName ?? t("board.messagePlaceholderFallback");

  return (
    <Dialog open={!!pendingChat} onOpenChange={(open) => { if (!open) { closeNewChat(); setMessage(""); } }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" />
            {t("board.chatWith")} {pendingChat?.agentName}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="rounded-xl border border-border/80 bg-muted/30 p-3 shadow-sm transition-colors focus-within:border-primary/60 focus-within:bg-background focus-within:shadow-[0_0_0_1px_rgba(113,112,255,0.18)]"
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground/80">
              {t("board.messageLabel")}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {t("board.enterToSendHint")}
            </p>
          </div>
          <Textarea
            variant="composer"
            placeholder={`${t("board.messagePlaceholderPrefix")} ${messagePlaceholderName}…`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            autoFocus
            rows={3}
            className="min-h-[96px] resize-y"
          />
          <div className="mt-3 flex justify-end">
            <Button
              type="submit"
              disabled={!message.trim() || sending}
              size="sm"
              className="min-w-24"
            >
              <Send className="h-4 w-4" />
              {sending ? t("board.sending") : t("board.send")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
