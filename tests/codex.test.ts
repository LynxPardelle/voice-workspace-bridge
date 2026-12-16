import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { CodexReader } from '../packages/runtimes/codex/index.js';

const cwd = resolve('synthetic-project');
const threadId = '00000000-0000-0000-0000-000000000000';
const marker = 'synthetic-anchor';
const thread = { id: threadId, cwd, status: { type: 'notLoaded' } };
const user = { type: 'userMessage', content: [{ type: 'text', text: marker }] };
const answer = { type: 'agentMessage', text: marker };
const turn = { id: 'one', itemsView: 'full', status: 'completed', items: [user] };

test('Codex catalog pages are projected without personal metadata or hidden models', async () => {
  const requests: string[] = [];
  const probe = new CodexReader(async (method, params) => {
    requests.push(method);
    switch (method) {
      case 'account/read':
        assert.equal(params.refreshToken, false);
        return { account: { type: 'chatgpt', email: 'private@example.invalid' }, userId: 'private' };
      case 'model/list':
        if (params.cursor === null) return { data: [{ hidden: true }], nextCursor: 'more' };
        assert.equal(params.cursor, 'more');
        return { data: [{
          model: 'test', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
        }], nextCursor: null };
      case 'skills/list':
        assert.deepEqual(params.cwds, [cwd]);
        return { data: [{ cwd, skills: [{ name: 'private', enabled: true }, { enabled: false }], errors: [] }] };
      case 'app/installed':
        assert.equal(params.forceRefresh, false);
        return { apps: [{ enabled: true, callable: false }, { enabled: true, callable: true }] };
      default:
        throw new Error('Unexpected method');
    }
  });
  assert.deepEqual(await probe.inspect(cwd), {
    auth: 'chatgpt', models: [{ model: 'test', efforts: ['low'] }],
    skills: { installed: 2, enabled: 1, errors: 0 }, apps: { installed: 2, enabled: 2, callable: 1 },
  });
  assert.deepEqual(requests, ['account/read', 'model/list', 'model/list', 'skills/list', 'app/installed']);
});

test('Codex unavailable catalogs stay unknown and account type does not trigger login', async () => {
  const probe = new CodexReader(async method => {
    if (method === 'account/read') return { account: { type: 'apiKey' } };
    throw new Error('Unavailable');
  });
  assert.deepEqual(await probe.inspect(cwd), { auth: 'apiKey', models: null, skills: null, apps: null });
});

test('Codex checks ID and working directory before requesting any history', async () => {
  for (const other of [{ ...thread, id: 'other' }, { ...thread, cwd: resolve('elsewhere') }]) {
    const probe = new CodexReader(async method => {
      assert.equal(method, 'thread/read');
      return { thread: other };
    });
    await assert.rejects(probe.verify(cwd, threadId, marker), /identity mismatch/);
    await assert.rejects(probe.verify(cwd, threadId, ' '), /distinctive marker/);
    await assert.rejects(probe.verify(cwd, 'bad-id', marker), /UUID/);
  }
});

test('Codex verifies a paginated test exchange without resuming a thread or returning text', async () => {
  const probe = new CodexReader(async (method, params) => {
    assert.equal(params.threadId, threadId);
    if (method === 'thread/read') {
      assert.equal(params.includeTurns, false);
      return { thread: { ...thread, preview: 'private' } };
    }
    assert.equal(method, 'thread/turns/list');
    assert.equal(params.itemsView, 'full');
    assert.equal(params.sortDirection, 'asc');
    if (params.cursor === null) return { data: [turn], nextCursor: 'more' };
    return { data: [{ ...turn, id: 'two', items: [answer] }], nextCursor: null };
  });
  assert.deepEqual(await probe.verify(cwd, threadId, marker), {
    verified: true, userMarker: true, assistantMarker: true, laterTurnMarker: true,
    turns: 2, completed: 2, lastStatus: 'completed', status: 'notLoaded',
  });
});

test('Codex ignores preview, tool output and assistant-only matches', async () => {
  const probe = new CodexReader(async method => method === 'thread/read'
    ? { thread: { ...thread, preview: marker } }
    : { data: [{ ...turn, items: [answer, { type: 'commandExecution', text: marker }] }], nextCursor: null });
  const result = await probe.verify(cwd, threadId, marker);
  assert.equal(result.verified, false);
  assert.equal(result.assistantMarker, false);
});

test('Codex cannot confirm an interrupted assistant response or incomplete history', async () => {
  const interrupted = { ...turn, status: 'interrupted', items: [user, answer] };
  const probe = new CodexReader(async method => method === 'thread/read'
    ? { thread } : { data: [interrupted], nextCursor: null });
  const result = await probe.verify(cwd, threadId, marker);
  assert.equal(result.verified, true);
  assert.equal(result.assistantMarker, false);
  assert.equal(result.completed, 0);
  for (const data of [[turn, turn], [{ ...turn, itemsView: 'summary' }]]) {
    const partial = new CodexReader(async method => method === 'thread/read'
      ? { thread } : { data, nextCursor: null });
    await assert.rejects(partial.verify(cwd, threadId, marker), /Incomplete/);
  }
});
