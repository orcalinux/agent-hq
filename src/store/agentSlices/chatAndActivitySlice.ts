import type { TerminalLogEntry } from '../../types';
import { DEFAULT_MANAGER_CHAT_MESSAGES } from '../defaultState';
import { ACTIVITY_LIMIT, formatClock, LOG_LIMIT, pushTerminalLog, uid } from './shared';
import type { AgentSliceCreator, ChatAndActivitySlice } from './types';

export { ACTIVITY_LIMIT, formatClock, LOG_LIMIT, pushTerminalLog };
export type { ChatAndActivitySlice };

export const createChatAndActivitySlice: AgentSliceCreator<ChatAndActivitySlice> = (set) => ({
  managerChatMessages: DEFAULT_MANAGER_CHAT_MESSAGES,
  chatDraft: '',
  chatAttachments: [],
  chatImages: [],
  pendingChatRetry: null,
  terminalLogs: [],
  activity: [],

  appendChatMessage: (msg) => {
    const id = msg.id ?? uid('msg');
    set((s) => ({ managerChatMessages: [...s.managerChatMessages, { ...msg, id, timestamp: Date.now() }] }));
    return id;
  },

  updateChatMessage: (id, patch) =>
    set((s) => ({
      managerChatMessages: s.managerChatMessages.map((m) =>
        m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m,
      ),
    })),

  clearChat: () => set({ managerChatMessages: [] }),
  setChatDraft: (chatDraft) => set({ chatDraft }),

  setChatAttachments: (files) =>
    set((s) => ({
      chatAttachments: typeof files === 'function' ? files(s.chatAttachments) : files,
    })),

  setChatImages: (images) =>
    set((s) => ({
      chatImages: typeof images === 'function' ? images(s.chatImages) : images,
    })),

  setPendingChatRetry: (pendingChatRetry) => set({ pendingChatRetry }),

  logActivity: (event) =>
    set((s) => {
      const now = Date.now();
      const agent = event.agentId ? s.agents[event.agentId] : undefined;
      const level: TerminalLogEntry['level'] =
        event.level === 'error' ? 'error' : event.level === 'warn' ? 'warn' : event.level === 'success' ? 'qa_pass' : 'info';
      return {
        activity: [...s.activity.slice(-(ACTIVITY_LIMIT - 1)), { ...event, id: uid('act'), timestamp: now }],
        terminalLogs: pushTerminalLog({ level, text: event.text, agentId: event.agentId, agentName: agent?.name }, s.terminalLogs),
      };
    }),

  clearTerminalLogs: () => set({ terminalLogs: [] }),
  addTerminalLog: (entry) => set((s) => ({ terminalLogs: pushTerminalLog(entry, s.terminalLogs) })),
});
