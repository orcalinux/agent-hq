import { callComputer, computerStatus, computerTools, setComputerAccess } from '../computerUse';
import { getWorkspaceRoot } from '../config';
import { closeTerminal, createTerminal, listTerminals, resizeTerminal, streamTerminal, writeTerminal } from '../pty';
import { isLoopbackRequest } from '../security';
import { asHttpError, HttpError, readJson, readTerminalJson, type RouteHandler, send } from './http';

function assertLoopbackDesktopAccess(req: Parameters<RouteHandler>[0]): void {
  if (!isLoopbackRequest(req)) throw new HttpError(403, 'Desktop access is available only on this computer.');
}

const getComputerStatus: RouteHandler = async (req, res) => {
  assertLoopbackDesktopAccess(req);
  send(res, 200, await computerStatus());
};

const updateComputerAccess: RouteHandler = async (req, res) => {
  assertLoopbackDesktopAccess(req);
  const body = await readJson(req);
  if (body.access !== 'off' && body.access !== 'read' && body.access !== 'control') throw new HttpError(400, 'Choose off, read or control.');
  try {
    send(res, 200, await setComputerAccess(body.access));
  } catch (err) {
    throw new HttpError(409, (err as Error).message);
  }
};

const listComputerTools: RouteHandler = async (req, res) => {
  assertLoopbackDesktopAccess(req);
  send(res, 200, { tools: await computerTools() });
};

const callComputerTool: RouteHandler = async (req, res) => {
  assertLoopbackDesktopAccess(req);
  const body = await readJson(req);
  if (typeof body.name !== 'string') throw new HttpError(400, 'Choose a computer tool.');
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    send(res, 200, { result: await callComputer(body.name, body.arguments, controller.signal) });
  } catch (err) {
    const msg = (err as Error).message;
    if (/not allowed|access is off/i.test(msg)) throw new HttpError(403, msg);
    if (/must be|Unsupported|needs |element_token/i.test(msg)) throw new HttpError(400, msg);
    throw new HttpError(409, msg);
  }
};

const listTerminalSessions: RouteHandler = async (_req, res) => {
  send(res, 200, { ok: true, sessions: listTerminals(), root: getWorkspaceRoot() });
};

const createTerminalSession: RouteHandler = async (req, res) => {
  const body = await readTerminalJson(req);
  try {
    send(res, 200, { ok: true, session: await createTerminal({ cwd: getWorkspaceRoot(), cols: body.cols, rows: body.rows }) });
  } catch (err) {
    throw asHttpError(err);
  }
};

const streamTerminalSession: RouteHandler = async (req, res, url) => {
  try {
    streamTerminal(req, res, url.searchParams.get('id'));
  } catch (err) {
    throw asHttpError(err);
  }
};

const writeTerminalInput: RouteHandler = async (req, res) => {
  const body = await readTerminalJson(req);
  try {
    writeTerminal(body.id, body.data);
  } catch (err) {
    throw asHttpError(err);
  }
  send(res, 200, { ok: true });
};

const resizeTerminalSession: RouteHandler = async (req, res) => {
  const body = await readTerminalJson(req);
  try {
    resizeTerminal(body.id, body.cols, body.rows);
  } catch (err) {
    throw asHttpError(err);
  }
  send(res, 200, { ok: true });
};

const closeTerminalSession: RouteHandler = async (req, res) => {
  const body = await readTerminalJson(req);
  try {
    closeTerminal(body.id);
  } catch (err) {
    throw asHttpError(err);
  }
  send(res, 200, { ok: true });
};

/** Integrated PTY terminal and Computer Use desktop automation route handlers. */
export const terminalAndComputerHandlers = {
  getComputerStatus,
  updateComputerAccess,
  listComputerTools,
  callComputerTool,
  listTerminalSessions,
  createTerminalSession,
  streamTerminalSession,
  writeTerminalInput,
  resizeTerminalSession,
  closeTerminalSession,
} satisfies Record<string, RouteHandler>;
