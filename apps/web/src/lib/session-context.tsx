import { createContext, useContext, type ReactNode } from "react";

export interface ProtectedSession {
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
    admin?: boolean;
  };
}

const ProtectedSessionContext = createContext<ProtectedSession | null>(null);

export function ProtectedSessionProvider({
  children,
  session,
}: {
  children: ReactNode;
  session: ProtectedSession;
}) {
  return (
    <ProtectedSessionContext.Provider value={session}>
      {children}
    </ProtectedSessionContext.Provider>
  );
}

export function useProtectedSession(): ProtectedSession {
  const session = useContext(ProtectedSessionContext);
  if (!session) {
    throw new Error("useProtectedSession must be used inside ProtectedRoute");
  }
  return session;
}
