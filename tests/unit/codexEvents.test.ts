import { describe, expect, it } from 'vitest';
import { parseCodexEvents } from '../../server/codexEvents';

describe('Codex event accounting', () => {
  it('keeps the final answer and counts cache reads once', () => {
    const result = parseCodexEvents([
      '{"type":"thread.started","thread_id":"a"}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"Checking"}}',
      '{"type":"item.completed","item":{"type":"reasoning","text":"private reasoning"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"READY"}}',
      '{"type":"turn.completed","usage":{"input_tokens":93863,"cached_input_tokens":3968,"output_tokens":5}}',
    ].join('\n'));
    expect(result).toEqual({ text: 'READY', usage: { inputTokens: 89895, cacheReadTokens: 3968, outputTokens: 5, totalTokens: 93868 } });
  });

  it('sums completed turns, accepts zero usage and never invents it from logs', () => {
    const event = '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":4,"output_tokens":2}}';
    expect(parseCodexEvents(`${event}\n${event}`).usage).toEqual({ inputTokens: 12, cacheReadTokens: 8, outputTokens: 4, totalTokens: 24 });
    expect(parseCodexEvents('{"type":"turn.completed","usage":{"input_tokens":0,"output_tokens":0}}').usage?.totalTokens).toBe(0);
    expect(parseCodexEvents('tokens used 10').usage).toBeUndefined();
    expect(parseCodexEvents('null\n[]\nno json').text).toBe('');
  });

  it('surfaces a terminal error while ignoring nonfatal item diagnostics', () => {
    expect(parseCodexEvents('{"type":"item.completed","item":{"type":"error","message":"metadata warning"}}').error).toBeUndefined();
    expect(parseCodexEvents('{"type":"turn.failed","error":{"message":"quota exceeded"}}').error).toBe('quota exceeded');
  });

  it('reads completed messages of every message item type from text and structured content', () => {
    for (const type of ['agent_message', 'message', 'assistant_message']) {
      expect(parseCodexEvents(JSON.stringify({ type: 'item.completed', item: { type, text: 'plain' } })).text).toBe('plain');
      expect(parseCodexEvents(JSON.stringify({ type: 'item.completed', item: { type, content: [{ type: 'output_text', text: 'Hel' }, { type: 'text', text: 'lo' }, { type: 'image', text: 'skip' }] } })).text).toBe('Hello');
    }
    expect(parseCodexEvents(JSON.stringify({ type: 'item.completed', item: { type: 'reasoning', text: 'private' } })).text).toBe('');
    // an empty later message does not erase an earlier real answer
    expect(parseCodexEvents([
      '{"type":"item.completed","item":{"type":"agent_message","text":"real"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":""}}',
    ].join('\n')).text).toBe('real');
  });

  it('falls back to streamed deltas only when no completed message arrives', () => {
    const deltas = [
      '{"type":"response.output_text.delta","delta":"Hel"}',
      '{"type":"agent_message_delta","delta":"lo "}',
      '{"type":"item.delta","item":{"type":"agent_message","delta":"world"}}',
      '{"type":"item.delta","delta":"!"}',
      '{"type":"item.delta","item":{"type":"reasoning","delta":" SECRET"}}',
    ];
    expect(parseCodexEvents(deltas.join('\n')).text).toBe('Hello world!');
    expect(parseCodexEvents([...deltas, '{"type":"item.completed","item":{"type":"agent_message","text":"Final"}}'].join('\n')).text).toBe('Final');
    expect(parseCodexEvents('{"type":"response.output_text.delta","delta":"   "}').text).toBe('');
  });

  it('uses the turn.completed final message as a fallback and keeps usage', () => {
    const usage = '"usage":{"input_tokens":10,"cached_input_tokens":0,"output_tokens":3}';
    expect(parseCodexEvents(`{"type":"turn.completed","final_message":"done",${usage}}`)).toEqual({
      text: 'done', usage: { inputTokens: 10, cacheReadTokens: 0, outputTokens: 3, totalTokens: 13 },
    });
    expect(parseCodexEvents('{"type":"turn.completed","output_text":"from output_text"}')).toEqual({ text: 'from output_text' });
    expect(parseCodexEvents('{"type":"turn.completed","final_message":{"text":"obj"}}').text).toBe('obj');
    const mixed = ['{"type":"response.output_text.delta","delta":"partial"}', '{"type":"turn.completed","final_message":"whole"}'].join('\n');
    expect(parseCodexEvents(mixed).text).toBe('whole');
  });

  it('still reports errors alongside recovered text', () => {
    const out = parseCodexEvents(['{"type":"response.output_text.delta","delta":"half"}', '{"type":"turn.failed","error":{"message":"boom"}}'].join('\n'));
    expect(out).toEqual({ text: 'half', error: 'boom' });
  });
});
