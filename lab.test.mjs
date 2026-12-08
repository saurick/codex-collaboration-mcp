import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { claimRun, loadLab, prepareLab, saveReceipt } from './laboratory.mjs';
import { makeRun } from './run.mjs';

const ownThread = '01940000-0000-7000-8000-000000000001';
const otherThread = '01940000-0000-7000-8000-000000000002';
const turnId = '01940000-0000-7000-8000-000000000003';

function fixture(context) {
  const parent = mkdtempSync(path.join(realpathSync(tmpdir()), 'codex-collab-test-'));
  context.after(() => rmSync(parent, { recursive: true, force: true }));
  return loadLab(prepareLab(path.join(parent, 'lab')));
}

function native(context, lab, override = {}) {
  let emit;
  let disconnect;
  let closed = false;
  const calls = [];
  const connect = async (onNotification, onClose) => {
    emit = onNotification;
    disconnect = onClose;
    return {
      close() { closed = true; },
      async request(method, params) {
        calls.push({ method, params });
        if (method === 'thread/start') return {
          cwd: lab.project, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false },
          activePermissionProfile: { id: lab.profile },
          thread: { id: ownThread, cwd: lab.project, createdAt: Date.parse('2026-12-08T00:00:00Z') / 1000, ephemeral: false },
          ...override,
        };
        if (method === 'turn/start') {
          if (override.turnError) throw override.turnError;
          emit({ method: 'turn/started', params: { threadId: ownThread, turn: { id: turnId } } });
          return { turn: { id: turnId } };
        }
        assert.equal(method, 'thread/name/set');
        return {};
      },
    };
  };
  const run = makeRun(lab, connect);
  const event = (method, params) => emit({ method, params: { threadId: ownThread, turnId, ...params } });
  return { run, event, calls, disconnect: () => disconnect(), isClosed: () => closed };
}

function command(lab, patch = {}) {
  return { type: 'commandExecution', cwd: lab.project, command: "/bin/zsh -lc '/bin/cat fixture.json'", exitCode: 0, aggregatedOutput: lab.fixtureText, ...patch };
}

const answer = (value, phase = 'final_answer') => ({ type: 'agentMessage', phase, text: JSON.stringify(value) });

async function stdio(context, lab) {
  const client = new Client({ name: 'lab-smoke', version: '1' });
  context.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('server.mjs'), lab.root, process.execPath], stderr: 'pipe' }));
  return client;
}

async function readTool(client, name, args = {}) {
  const response = await client.callTool({ name, arguments: args });
  assert.notEqual(response.isError, true);
  return JSON.parse(response.content[0].text);
}

test('one real scope is passed to the native adapter and only its result is delivered', async (context) => {
  const lab = fixture(context);
  const { run, event, calls, isClosed } = native(context, lab);
  assert.equal((await run.progress()).status, 'ready');
  const started = await run.start();
  assert.equal(started.status, 'running');
  assert.equal(started.name, '1208｜验证网页协作启动本机 Codex');
  assert.deepEqual(calls[0].params, { cwd: lab.project, permissions: lab.profile, approvalPolicy: 'never', ephemeral: false });
  assert.equal(calls[2].params.threadId, ownThread);
  assert.equal(calls[2].params.input[0].text.includes(lab.expected.labCode), false);
  event('turn/completed', { threadId: otherThread, turn: { id: turnId, status: 'completed' } });
  assert.equal(run.result().status, 'running');
  const pendingProgress = run.progress(10);
  event('item/started', { item: command(lab) });
  assert.equal((await pendingProgress).events.at(-1).step, 'fixture_read_started');
  event('item/completed', { item: command(lab, { aggregatedOutput: 'outside value' }) });
  event('item/completed', { item: command(lab) });
  event('item/completed', { item: answer(lab.expected) });
  event('turn/completed', { turn: { id: turnId, status: 'completed' } });
  assert.equal(isClosed(), true);
  assert.equal(run.result().status, 'completed');
  assert.deepEqual(run.result().result, lab.expected);
  assert.equal(JSON.stringify(run.result()).includes('outside value'), false);
  const reconnected = makeRun(lab, () => assert.fail('a reconnect must never launch a second task'));
  assert.equal((await reconnected.start()).threadId, ownThread);
  assert.deepEqual(reconnected.result().result, lab.expected);
});

test('a profile or directory mismatch prevents turn/start', async (context) => {
  const lab = fixture(context);
  const { run, calls } = native(context, lab, { cwd: path.dirname(lab.project) });
  const receipt = await run.start();
  assert.equal(receipt.reason, 'NATIVE_THREAD_SCOPE_MISMATCH');
  assert.equal(receipt.threadId, undefined);
  assert.deepEqual(calls.map(({ method }) => method), ['thread/start']);
});

test('concurrent clients reserve exactly one thread and one turn', async (context) => {
  const lab = fixture(context);
  const { run, event, calls } = native(context, lab);
  const second = makeRun(lab, () => assert.fail('only the reservation owner may connect'));
  const [accepted, ...parallel] = await Promise.all([run.start(), ...Array.from({ length: 12 }, () => second.start())]);
  assert.equal(accepted.turnId, turnId);
  assert.ok(parallel.every(({ status }) => status === 'starting' || status === 'running'));
  assert.deepEqual(calls.map(({ method }) => method), ['thread/start', 'thread/name/set', 'turn/start']);
  event('turn/completed', { turn: { id: turnId, status: 'interrupted' } });
  assert.equal((await second.progress()).status, 'interrupted');
});

test('the fixture must be a private local file, even when a symlink looks valid', (context) => {
  const lab = fixture(context);
  const fixturePath = path.join(lab.project, 'fixture.json');
  const sharedPath = path.join(lab.root, 'other-fixture.json');
  renameSync(fixturePath, sharedPath);
  symlinkSync(sharedPath, fixturePath);
  assert.throws(() => loadLab(lab.root), /one private read-only local file/);
});

test('a native turn completion without the exact fixture proof is incomplete', async (context) => {
  const missingProof = {
    'fixture stdout differs': (lab) => [command(lab, { aggregatedOutput: '{}' }), answer(lab.expected)],
    'command is unrelated': (lab) => [command(lab, { command: '/bin/true' }), answer(lab.expected)],
    'command was started in another directory': (lab) => [command(lab, { cwd: path.dirname(lab.project) }), answer(lab.expected)],
    'answer appeared only in commentary': (lab) => [command(lab), answer(lab.expected, 'commentary')],
    'the actual final answer differs': (lab) => [command(lab), answer(lab.expected), answer({ ...lab.expected, total: 0 })],
  };
  for (const [label, items] of Object.entries(missingProof)) {
    await context.test(label, async (check) => {
      const lab = fixture(check);
      const { run, event } = native(check, lab);
      await run.start();
      for (const item of items(lab)) event('item/completed', { item });
      event('turn/completed', { turn: { id: turnId, status: 'completed' } });
      assert.equal(run.result().status, 'failed');
      assert.equal(run.result().reason, 'FIXTURE_PROOF_MISSING');
      assert.equal(run.result().result, undefined);
    });
  }
});

test('the stdio surface accepts no foreign paths, thread identifiers or approval requests', async (context) => {
  const lab = fixture(context);
  const client = await stdio(context, lab);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ['start_codex_lab', 'observe_codex_lab', 'read_codex_lab_result']);
  assert.equal(tools.find(({ name }) => name === 'start_codex_lab').annotations.readOnlyHint, false);
  const invalid = await client.callTool({ name: 'start_codex_lab', arguments: { cwd: '/outside', prompt: 'arbitrary', threadId: otherThread } });
  assert.equal(invalid.isError, true);
  const invalidRead = await client.callTool({ name: 'read_codex_lab_result', arguments: { threadId: otherThread } });
  assert.equal(invalidRead.isError, true);
  const { content } = await client.callTool({ name: 'observe_codex_lab', arguments: {} });
  assert.equal(JSON.parse(content[0].text).status, 'ready');
});

test('a second native connection replays the same receipt and quiet reads carry no prior events', async (context) => {
  const lab = fixture(context);
  const { run, event } = native(context, lab);
  await run.start();
  const client = await stdio(context, lab);
  const initial = await readTool(client, 'observe_codex_lab');
  assert.equal(initial.threadId, ownThread);
  assert.equal(initial.turnId, turnId);
  const quiet = await readTool(client, 'observe_codex_lab', { cursor: initial.cursor });
  assert.deepEqual(quiet, { status: 'running', cursor: initial.cursor, events: [] });
  const observer = makeRun(lab, () => assert.fail('read cannot start a new session'));
  const waitForProof = observer.progress(10, initial.events.length);
  for (let i = 0; i < 50; i++) {
    event('item/started', { item: command(lab) });
    event('item/completed', { item: command(lab) });
    event('item/completed', { item: { type: 'reasoning', text: 'This noise must never be returned.' } });
  }
  assert.equal((await waitForProof).events.at(-1).step, 'fixture_read_finished');
  event('item/completed', { item: answer(lab.expected) });
  event('turn/completed', { turn: { id: turnId, status: 'completed' } });
  await client.close();
  const reconnected = await stdio(context, lab);
  const delta = await readTool(reconnected, 'observe_codex_lab', { cursor: initial.cursor, waitSeconds: 10 });
  assert.deepEqual(delta.events.map(({ step }) => step), ['fixture_read_started', 'fixture_read_finished', 'turn_terminal']);
  const full = await readTool(reconnected, 'observe_codex_lab');
  assert.deepEqual([...initial.events, ...delta.events], full.events);
  assert.equal(delta.cursor, full.cursor);
  assert.equal(delta.status, 'completed');
  const result = await readTool(reconnected, 'read_codex_lab_result');
  assert.deepEqual(result.result, lab.expected);
  assert.equal(result.events, undefined);
  for (const cursor of ['LAB-000000000000:0', `${lab.expected.labCode}:999`]) {
    const invalid = await reconnected.callTool({ name: 'observe_codex_lab', arguments: { cursor } });
    assert.equal(invalid.isError, true);
    assert.equal(JSON.parse(invalid.content[0].text).error, 'CURSOR_MISMATCH');
  }
});

test('losing the writer or an ambiguous dispatch never invents terminal state or restarts', async (context) => {
  await context.test('native reply times out after dispatch', async (check) => {
    const lab = fixture(check);
    const { run, calls } = native(check, lab, { turnError: new Error('APP_SERVER_turn/start_TIMEOUT') });
    const first = await run.start();
    assert.equal(first.status, 'unknown');
    assert.equal(first.events.at(-1).step, 'observation_ended');
    assert.deepEqual(await run.start(), first);
    assert.equal(calls.filter(({ method }) => method === 'turn/start').length, 1);
  });
  await context.test('native stream disconnects after acceptance', async (check) => {
    const lab = fixture(check);
    const { run, disconnect } = native(check, lab);
    await run.start();
    disconnect();
    assert.equal(run.result().status, 'unknown');
    assert.equal(run.result().reason, 'LOCAL_CONNECTION_CLOSED');
  });
  await context.test('worker disappears before saving a receipt', async (check) => {
    const lab = fixture(check);
    assert.equal(claimRun(lab), true);
    const run = makeRun(lab, () => assert.fail('claim must survive a crash'));
    assert.equal((await run.start()).reason, 'LAUNCH_RECEIPT_MISSING');
    assert.equal(run.result().status, 'unknown');
  });
  await context.test('a saved running receipt survives the loss of its worker', async (check) => {
    const lab = fixture(check);
    assert.equal(claimRun(lab), true);
    saveReceipt(lab, { status: 'running', labCode: lab.expected.labCode, events: [], runnerPid: 2147483647 });
    const run = makeRun(lab, () => assert.fail('claim must survive a crash'));
    assert.equal((await run.progress()).reason, 'LOCAL_WORKER_EXITED');
    assert.equal(run.result().status, 'unknown');
  });
});
