import type { Board, Card, Comment, List, Notification } from "./schemas/index.js";

// Client → Server
export type WsClientMessage =
  | { type: "join"; boardId: string }
  | { type: "leave"; boardId: string };

// Server → Client
export type WsServerMessage =
  | { type: "card.created"; card: Card }
  | { type: "card.moved"; cardId: string; listId: string; position: number }
  | { type: "card.updated"; card: Partial<Card> & { id: string } }
  | { type: "card.deleted"; cardId: string }
  | { type: "list.created"; list: List }
  | { type: "list.updated"; list: Partial<List> & { id: string } }
  | { type: "list.deleted"; listId: string }
  | { type: "project.updated"; projectId: string }
  | { type: "board.created"; boardId: string; projectId: string }
  | { type: "board.updated"; board: Partial<Board> & { id: string } }
  | { type: "board.deleted"; boardId: string }
  | { type: "comment.created"; comment: Comment }
  | { type: "notification"; notification: Notification }
  | { type: "agent.queued"; cardId: string; agentId: string }
  | { type: "agent.started"; cardId: string; agentId: string; taskId: string }
  | { type: "agent.progress"; cardId: string; agentId: string; message: string }
  | { type: "agent.completed"; cardId: string; agentId: string; taskId: string }
  | { type: "agent.failed"; cardId: string; agentId: string; error: string }
  | { type: "agent.log"; taskId: string; cardId: string; agentId: string; log: { step: number; type: string; toolName?: string; args?: Record<string, unknown>; result?: string; text?: string; timestamp: string } }
  | { type: "proposal.created"; projectId: string; proposalId: string; proposalType: string }
  | { type: "proposal.resolved"; proposalId: string; status: string; resultCardId?: string | null };

export type WsMessage = WsClientMessage | WsServerMessage;
