import { describe, expect, it } from 'vitest';
import { expandTaskMentions, helpText, interpretChatCommand, parseChatCommand, type ChatCommandContext } from '@/engine/chatCommands';
import { CHAT_COMMAND_SPECS, applyCompletion, chatSuggestions, completionToken } from '@/utils/chatCompletion';

const agents = {
  'agent-manager': { id: 'agent-manager', name: 'Sovereign', model: 'anthropic:claude' },
  'agent-frontend': { id: 'agent-frontend', name: 'Pulse', model: 'openai:cli:gpt-6-luna' },
  'agent-qa': { id: 'agent-qa', name: 'Sentinel', model: '' },
};
const availableModels = [
  { ref: 'anthropic:claude', label: 'Claude' },
  { ref: 'openai:cli:gpt-6-luna', label: 'GPT-6 Luna' },
  { ref: 'openai:cli:gpt-6-sol', label: 'GPT-6 Sol' },
];
const ctx: ChatCommandContext = { mode: 'ask', approval: 'auto', strategy: 'adaptive', running: false, sovereignModel: 'anthropic:claude', agents, availableModels };
const run = (text: string, over: Partial<ChatCommandContext> = {}) => interpretChatCommand(parseChatCommand(text)!, { ...ctx, ...over });

describe('chat command parsing', () => {
  it('ignores plain text, unknown commands and /remember', () => {
    for (const text of ['hello', '/unknown', '/remember x', 'say /plan', '/planning']) expect(parseChatCommand(text)).toBeNull();
  });
  it('reads name and rest, case-insensitively', () => {
    expect(parseChatCommand('/PLAN build a login page')).toEqual({ name: 'plan', rest: 'build a login page' });
    expect(parseChatCommand('  /status ')).toEqual({ name: 'status', rest: '' });
  });
});

describe('chat command behaviour', () => {
  it('/plan switches mode, and sends text when given', () => {
    expect(run('/plan')).toMatchObject({ actions: [{ type: 'mode', mode: 'plan' }], reply: expect.any(String) });
    const withPrompt = run('/build add a README');
    expect(withPrompt.actions).toEqual([{ type: 'mode', mode: 'build' }]);
    expect(withPrompt.prompt).toBe('add a README');
  });
  it('/approval only tightens; loosening needs the picker', () => {
    expect(run('/approval ask').actions).toEqual([{ type: 'approval', mode: 'ask' }]);
    expect(run('/approval full').error).toMatch(/picker/);
    expect(run('/approval full').actions).toEqual([]);
    expect(run('/approval nope').error).toMatch(/ask, auto or full/);
    expect(run('/approval auto').reply).toMatch(/already/);
  });
  it('/team, /open, /resume and /stop validate their input', () => {
    expect(run('/team fixed').actions).toEqual([{ type: 'strategy', strategy: 'fixed' }]);
    expect(run('/team').error).toBeTruthy();
    expect(run('/open reports').actions).toEqual([{ type: 'open', view: 'reports' }]);
    expect(run('/open mars').error).toBeTruthy();
    expect(run('/resume', { running: true }).error).toMatch(/already/);
    expect(run('/resume').actions).toEqual([{ type: 'resume' }]);
    expect(run('/stop').actions).toEqual([{ type: 'stop' }]);
  });
  it('/clear and /new are the same, /status and /help only reply', () => {
    expect(run('/new').actions).toEqual([{ type: 'clear' }]);
    expect(run('/status').reply).toContain('Approval: auto');
    expect(run('/status', { sovereignModel: '' }).reply).toContain('not set');
    expect(helpText()).toContain('/approval <ask|auto|full>');
    expect(helpText()).not.toContain('/new ·');
  });
});

describe('argument completion', () => {
  it('offers options after a command with arguments and replaces only the argument', () => {
    const token = completionToken('/approval a', 11)!;
    expect(token).toMatchObject({ kind: 'argument', command: 'approval', query: 'a' });
    expect(chatSuggestions(token, []).map((item) => item.insert)).toEqual(['ask', 'auto']);
    expect(applyCompletion('/approval a', token, chatSuggestions(token, [])[0]).text).toBe('/approval ask ');
    expect(completionToken('/open ', 6)).toMatchObject({ kind: 'argument', command: 'open', query: '' });
    expect(chatSuggestions(completionToken('/open ', 6)!, [])).toHaveLength(7);
  });
  it('does not offer arguments for commands without them', () => {
    expect(completionToken('/status x', 9)).toBeNull();
    expect(completionToken('/plan hello', 11)).toBeNull();
  });
  it('lists every command, marking those that take arguments', () => {
    const all = chatSuggestions(completionToken('/', 1)!, []);
    expect(all).toHaveLength(CHAT_COMMAND_SPECS.length);
    expect(all.find((item) => item.id === 'team')?.hasArgs).toBe(true);
    expect(all.find((item) => item.id === 'help')?.hasArgs).toBe(false);
  });
});

describe('/model, /btw, /consult and #task mentions', () => {
  it('/model shows current model, sets Sovereign or @Agent model, and catches ambiguous/missing models', () => {
    expect(run('/model').reply).toContain('anthropic:claude');
    expect(run('/model @Pulse').reply).toContain('Pulse model: openai:cli:gpt-6-luna');
    expect(run('/model luna').actions).toEqual([{ type: 'model', agentId: 'agent-manager', model: 'openai:cli:gpt-6-luna' }]);
    expect(run('/model @Pulse openai:cli:gpt-6-sol').actions).toEqual([{ type: 'model', agentId: 'agent-frontend', model: 'openai:cli:gpt-6-sol' }]);
    expect(run('/model gpt-6').error).toMatch(/Multiple models match/);
    expect(run('/model nonexistent-99').error).toMatch(/No connected model/);
    expect(run('/model @Nobody claude').error).toMatch(/No agent is called/);
  });

  it('/btw and /consult validate arguments and produce typed actions', () => {
    expect(run('/btw').error).toMatch(/side question/);
    expect(run('/btw what test command runs?')).toEqual({ actions: [{ type: 'btw', prompt: 'what test command runs?' }] });
    expect(run('/consult').error).toMatch(/Name an agent/);
    expect(run('/consult @Sentinel').error).toMatch(/Write a question/);
    expect(run('/consult @Ghost hello').error).toMatch(/No agent is called Ghost/);
    expect(run('/consult @Sentinel check #t1')).toEqual({ actions: [{ type: 'consult', agentId: 'agent-qa', prompt: 'check #t1' }] });
  });

  it('expandTaskMentions appends structured context for matching #taskIds only', () => {
    const expanded = expandTaskMentions('Why did #t2 fail after #t1 and #missing?', [
      { id: 't1', title: 'Parser', status: 'completed', agentName: 'Atlas' },
      { id: 't2', title: 'CLI', status: 'failed', agentName: 'Pulse', qaFeedback: 'Fix exit code 2', error: 'exit 1' },
    ]);
    expect(expanded).toContain('Referenced tasks:');
    expect(expanded).toContain('#t2 "CLI" [failed · Pulse]');
    expect(expanded).toContain('QA feedback: Fix exit code 2');
    expect(expanded).toContain('#t1 "Parser" [completed · Atlas]');
    expect(expanded).not.toContain('#missing\n');
    expect(expandTaskMentions('No mentions here', [{ id: 't1', title: 'Parser', status: 'completed' }])).toBe('No mentions here');
  });
});

describe('/progress, /checkpoint, and /continue commands', () => {
  it('validates /progress, /checkpoint notes, and /continue running/idle state', () => {
    expect(run('/progress')).toEqual({ actions: [{ type: 'progress' }] });
    expect(run('/checkpoint').error).toMatch(/summary note/i);
    expect(run('/checkpoint Auth routes passing')).toEqual({
      actions: [{ type: 'checkpoint', note: 'Auth routes passing' }],
    });
    expect(run('/continue')).toEqual({ actions: [{ type: 'continue' }] });
    expect(run('/continue focus on integration tests')).toEqual({
      actions: [{ type: 'continue', prompt: 'focus on integration tests' }],
    });
    expect(run('/continue', { running: true }).error).toMatch(/already active/i);
  });
});
