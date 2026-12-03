import { describe, expect, it } from 'vitest';
import { adoptMentorRevision, extractFileBlocks, extractJson, parsePlan, parseQaVerdict, topoOrder } from '../../src/engine/orchestratorParsing';

describe('orchestrator parsing', () => {
  it('extracts JSON from fenced, bare and reasoning-prefixed responses', () => {
    expect(extractJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(extractJson('<think>{"no": true}</think>Here: {"b": "}"} trailing')).toEqual({ b: '}' });
    expect(() => extractJson('no json here')).toThrow();
  });

  it('orders by dependencies and rejects cycles', () => {
    const order = topoOrder([
      { id: 'b', dependsOn: ['a'] },
      { id: 'a', dependsOn: [] },
    ]).map((t) => t.id);
    expect(order).toEqual(['a', 'b']);
    expect(() => topoOrder([{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }])).toThrow(/cycle/);
  });

  it('extracts file blocks and drops unsafe paths', () => {
    const text = '```ts path=src/a.ts\nexport const a = 1;\n```\n```ts path=../evil.ts\nx\n```\n```sh path=/etc/passwd\nx\n```';
    expect(extractFileBlocks(text)).toEqual([{ path: 'src/a.ts', content: 'export const a = 1;\n' }]);
  });

  it('keeps the final newline the file had before the closing fence', () => {
    expect(extractFileBlocks('```ts path=a.ts\nline 1\nline 2\n```')[0].content).toBe('line 1\nline 2\n');
    expect(extractFileBlocks('```md path=empty.md\n```')[0].content).toBe('');
  });

  it('normalizes QA verdicts and unknown task ids', () => {
    const verdict = parseQaVerdict('{"verdict":"Reject","summary":"s","issues":[{"taskId":"t9","problem":"p"}]}', ['t1']);
    expect(verdict).toEqual({ verdict: 'reject', summary: 's', issues: [{ taskId: '', problem: 'p' }] });
  });

  it('resolves requirement references like #22 to the owning task when tasks are provided', () => {
    const tasks = [
      { id: 't1', title: 'Percent split', description: 'Handle #21 percent mode' },
      { id: 't2', title: 'Simplify DP', description: 'Fix issue #22 complexity for 16 members' },
    ];
    const verdict = parseQaVerdict(
      '{"verdict":"reject","summary":"missed","issues":[{"taskId":"#22","problem":"slow DP","path":"settle.py","evidence":"for subset in subsets:"}]}',
      ['t1', 't2'],
      tasks,
    );
    expect(verdict.issues[0].taskId).toBe('t2');
    const unmatched = parseQaVerdict(
      '{"verdict":"reject","summary":"missed","issues":[{"taskId":"#2","problem":"wrong id"}]}',
      ['t1', 't2'],
      tasks,
    );
    expect(unmatched.issues[0].taskId).toBe('');
  });

  it('keeps the junior files when a mentor revision drops them', () => {
    const junior = '```py path=a.py\nx = 1\n```';
    expect(adoptMentorRevision(junior, 'Looks fine but unverified.')).toBe(junior);
    expect(adoptMentorRevision(junior, undefined)).toBe(junior);
    const fixed = '```py path=a.py\nx = 2\n```';
    expect(adoptMentorRevision(junior, fixed)).toBe(fixed);
    expect(adoptMentorRevision('no files here', 'prose')).toBe('prose');
  });

  it('parses 4-backtick file blocks containing inner triple fences and drops Windows drive paths', () => {
    const md = '````md path=docs/guide.md\n```ts\nconst x = 1;\n```\n````\n```txt path=C:\\temp\\bad.txt\nno\n```';
    expect(extractFileBlocks(md)).toEqual([{ path: 'docs/guide.md', content: '```ts\nconst x = 1;\n```\n' }]);
  });

  it('renames reserved qa-review and duplicate task ids in parsePlan', () => {
    const agents = {
      'agent-backend': {
        id: 'agent-backend',
        name: 'Titan',
        title: 'Backend',
        role: 'backend' as const,
        description: '',
        systemPrompt: '',
        model: '',
        capabilities: [],
        reviewResponsibilities: '',
        autonomyLevel: 'Semi-Autonomous' as const,
        status: 'idle' as const,
        avatar: 'TI',
        accentColor: '#3b82f6',
        tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostUSD: 0, calls: 0, unpricedTokens: 0 },
        taskProgress: 0,
        taskHistory: [],
      },
    };
    const parsed = parsePlan(
      JSON.stringify({
        summary: 's',
        tasks: [
          { id: 'qa-review', title: 'Hijack QA', description: 'd', agentId: 'agent-backend', dependsOn: [] },
          { id: 't1', title: 'Step 1', description: 'd', agentId: 'agent-backend', dependsOn: [] },
          { id: 't1', title: 'Step 2', description: 'd', agentId: 'agent-backend', dependsOn: ['qa-review', 't1'] },
        ],
      }),
      agents,
    );
    expect(parsed.tasks.map((t) => t.id).includes('qa-review')).toBe(false);
    expect(new Set(parsed.tasks.map((t) => t.id)).size).toBe(3);
  });

  it('extracts JSON from later fences when an earlier code block is not valid JSON', () => {
    const reply = '```ts\nconst notJson = { broken: true\n```\n```json\n{"ok": true, "count": 2}\n```';
    expect(extractJson(reply)).toEqual({ ok: true, count: 2 });
  });
});
