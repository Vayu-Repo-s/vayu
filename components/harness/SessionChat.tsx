"use client";

import { useState } from "react";
import { ChatPanel, type ChatSendState } from "@/components/ChatPanel";
import { ChatPresentationContext } from "@/components/WorkspaceChat";
import type { Session } from "@/components/harness/useSessions";
import type { ComposerRequest } from "@/components/harness/useComposer";

const presentation = { expanded: true, revealWorkspace: () => {} };
const noContext = {};

export interface SessionChatProps {
  /** The open session. */
  session: Session;
  /** Opens another session (`/review` outside this week's review). */
  selectSession(threadId: string): void;
  /**
   * A dashboard card in the conversation was opened: show the main dashboard
   * in the right panel. Resolve true once it is showing.
   */
  onOpenDashboard?(): Promise<boolean>;
  /** The right panel is showing the dashboard (the card says "Open"). */
  dashboardOpen?: boolean;
  /** The dashboard panel's "Ask Vayu" / "Import" for the composer. */
  composerRequest?: ComposerRequest | null;
  /** The composer ran `composerRequest`; clear it. */
  onComposerRequestHandled?(): void;
}

/**
 * The harness centre: the selected session's conversation and composer
 * (design.md §0.1). Fills its container. Remounts per session, so scroll,
 * drafts and reply state never leak from one session into another.
 */
export function SessionChat(props: SessionChatProps) {
  return <SessionConversation key={props.session.threadId} {...props} />;
}

function SessionConversation({
  session,
  selectSession,
  onOpenDashboard,
  dashboardOpen,
  composerRequest,
  onComposerRequestHandled,
}: SessionChatProps) {
  const [chatState, setChatState] = useState<ChatSendState>({
    lastSend: null,
  });
  // The card the trader last opened, so it reads as selected while the
  // right panel shows the dashboard.
  const [openedCard, setOpenedCard] = useState<string | null>(null);
  return (
    <ChatPresentationContext.Provider value={presentation}>
      <ChatPanel
        sessionThreadId={session.threadId}
        harness={{
          session,
          selectSession,
          request: composerRequest,
          onRequestHandled: onComposerRequestHandled,
        }}
        openContext={noContext}
        activeDashboardId={dashboardOpen ? openedCard : null}
        chatState={chatState}
        onChatSent={(res, label) =>
          setChatState({ lastSend: { ...res, label } })
        }
        onOpenDashboard={async (id) => {
          if (!onOpenDashboard || !(await onOpenDashboard())) return false;
          setOpenedCard(id);
          return true;
        }}
      />
    </ChatPresentationContext.Provider>
  );
}
