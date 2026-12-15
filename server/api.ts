import type { IncomingMessage, ServerResponse } from 'http';
import { FontError } from './fonts';
import { MemoryError } from './memory';
import { ProgressError } from './progress';
import { RunManagerError } from './runManager';
import { isLoopbackRequest } from './security';
import { HttpError, type RouteHandler, send } from './routes/http';
import { memoryAndProgressHandlers } from './routes/memoryAndProgress';
import { providerHandlers } from './routes/providers';
import { terminalAndComputerHandlers } from './routes/terminalAndComputer';
import { workspaceHandlers } from './routes/workspace';

const routes: Record<string, RouteHandler> = {
  'GET /api/health': workspaceHandlers.health,
  'POST /api/network/probe': providerHandlers.networkProbe,
  'GET /api/openapi.json': workspaceHandlers.openapi,
  'GET /api/runs': memoryAndProgressHandlers.listRuns,
  'POST /api/runs': memoryAndProgressHandlers.startRun,
  'GET /api/runs/detail': memoryAndProgressHandlers.getRunDetail,
  'GET /api/runs/stream': memoryAndProgressHandlers.streamRun,
  'POST /api/runs/cancel': memoryAndProgressHandlers.cancelRun,
  'POST /api/runs/apply': memoryAndProgressHandlers.applyRun,
  'GET /api/runs/journal': memoryAndProgressHandlers.getRunJournal,
  'PUT /api/runs/journal': memoryAndProgressHandlers.saveRunJournal,
  'DELETE /api/runs/journal': memoryAndProgressHandlers.clearRunJournal,
  'GET /api/progress': memoryAndProgressHandlers.getProgress,
  'POST /api/progress/goals': memoryAndProgressHandlers.upsertProgressGoal,
  'PATCH /api/progress/goal': memoryAndProgressHandlers.patchProgressGoal,
  'DELETE /api/progress/goal': memoryAndProgressHandlers.deleteProgressGoal,
  'POST /api/progress/checkpoint': memoryAndProgressHandlers.addProgressCheckpoint,
  'POST /api/progress/context': memoryAndProgressHandlers.getProgressContext,
  'PUT /api/progress/settings': memoryAndProgressHandlers.updateProgressSettings,
  'GET /api/connections': providerHandlers.listConnections,
  'GET /api/connections/detect': providerHandlers.detectConnections,
  'GET /api/agents/updates': providerHandlers.agentUpdates,
  'GET /api/computer/status': terminalAndComputerHandlers.getComputerStatus,
  'PUT /api/computer/access': terminalAndComputerHandlers.updateComputerAccess,
  'GET /api/computer/tools': terminalAndComputerHandlers.listComputerTools,
  'POST /api/computer/call': terminalAndComputerHandlers.callComputerTool,
  'GET /api/workers/settings': workspaceHandlers.getWorkersSettings,
  'PUT /api/workers/settings': workspaceHandlers.updateWorkersSettings,
  'POST /api/workers/stage': workspaceHandlers.stageWorker,
  'POST /api/workers/verify': workspaceHandlers.verifyWorker,
  'GET /api/magpie/quotas': providerHandlers.getMagpieQuotas,
  'POST /api/magpie/groups': providerHandlers.syncMagpieGroups,
  'POST /api/magpie/groups/remove': providerHandlers.removeMagpieGroups,
  'GET /api/terminal/sessions': terminalAndComputerHandlers.listTerminalSessions,
  'POST /api/terminal/sessions': terminalAndComputerHandlers.createTerminalSession,
  'GET /api/terminal/stream': terminalAndComputerHandlers.streamTerminalSession,
  'POST /api/terminal/input': terminalAndComputerHandlers.writeTerminalInput,
  'POST /api/terminal/resize': terminalAndComputerHandlers.resizeTerminalSession,
  'POST /api/terminal/close': terminalAndComputerHandlers.closeTerminalSession,
  'POST /api/workspace/open-terminal': workspaceHandlers.openTerminal,
  'POST /api/connections/test': providerHandlers.testConnection,
  'POST /api/connections/connect': providerHandlers.connectProvider,
  'POST /api/connections/disconnect': providerHandlers.disconnectProvider,
  'POST /api/models/rescan': providerHandlers.rescanModels,
  'POST /api/connections/refresh': providerHandlers.refreshConnection,
  'POST /api/chat': providerHandlers.chatStream,
  'GET /api/memory': memoryAndProgressHandlers.getMemory,
  'GET /api/memory/status': memoryAndProgressHandlers.getMemoryStatus,
  'POST /api/memory/lessons': memoryAndProgressHandlers.addMemoryLessons,
  'PATCH /api/memory/lesson': memoryAndProgressHandlers.updateMemoryLesson,
  'DELETE /api/memory/lesson': memoryAndProgressHandlers.deleteMemoryLesson,
  'POST /api/memory/search': memoryAndProgressHandlers.searchMemoryLessons,
  'POST /api/memory/context': memoryAndProgressHandlers.getMemoryContext,
  'POST /api/memory/embedding': memoryAndProgressHandlers.setEmbeddingModel,
  'POST /api/memory/reindex': memoryAndProgressHandlers.reindexMemory,
  'POST /api/memory/embedding/pull': memoryAndProgressHandlers.pullEmbeddingModel,
  'GET /api/workspace': workspaceHandlers.getWorkspace,
  'POST /api/workspace/root': workspaceHandlers.setWorkspaceRoot,
  'GET /api/fs/browse': workspaceHandlers.browseFs,
  'POST /api/workspace/create': workspaceHandlers.createWorkspace,
  'POST /api/workspace/clone': workspaceHandlers.cloneWorkspace,
  'GET /api/workspace/files': workspaceHandlers.listWorkspaceFiles,
  'GET /api/workspace/file': workspaceHandlers.readWorkspaceFile,
  'PUT /api/workspace/file': workspaceHandlers.writeWorkspaceFile,
  'DELETE /api/workspace/file': workspaceHandlers.deleteWorkspaceFile,
  'POST /api/workspace/upload': workspaceHandlers.uploadWorkspaceFiles,
  'GET /api/workspace/git': workspaceHandlers.getWorkspaceGit,
  'GET /api/workspace/allowed-commands': workspaceHandlers.getAllowedCommands,
  'POST /api/workspace/execute': workspaceHandlers.executeWorkspaceCommand,
  'GET /api/fonts': workspaceHandlers.listFonts,
  'POST /api/fonts/install': workspaceHandlers.installFont,
  'DELETE /api/fonts': workspaceHandlers.removeFont,
  'GET /api/fonts/file': workspaceHandlers.getFontFile,
};

/** Creates the HTTP/SSE middleware serving loopback-only Agent HQ `/api/*` endpoints. */
export function createApiMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    let url: URL;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      send(res, 400, { ok: false, error: 'Malformed request URL.' });
      return;
    }
    if (!url.pathname.startsWith('/api/')) return next();
    if (!isLoopbackRequest(req)) {
      send(res, 403, { ok: false, error: 'The Agent HQ API only accepts requests from this machine.' });
      return;
    }
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) {
      send(res, 404, { ok: false, error: `No route for ${req.method} ${url.pathname}` });
      return;
    }
    try {
      await handler(req, res, url);
    } catch (err) {
      const status =
        err instanceof HttpError ||
        err instanceof MemoryError ||
        err instanceof ProgressError ||
        err instanceof FontError ||
        err instanceof RunManagerError
          ? err.status
          : 500;
      if (!res.headersSent) send(res, status, { ok: false, error: (err as Error).message });
      else res.end();
    }
  };
}
