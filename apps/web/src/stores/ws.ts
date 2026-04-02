import { create } from "zustand";

type WsState = {
  status: "connecting" | "connected" | "disconnected";
  currentBoardId: string | null;
  setStatus: (status: WsState["status"]) => void;
  setCurrentBoardId: (boardId: string | null) => void;
};

export const useWsStore = create<WsState>((set) => ({
  status: "disconnected",
  currentBoardId: null,
  setStatus: (status) => set({ status }),
  setCurrentBoardId: (currentBoardId) => set({ currentBoardId }),
}));
