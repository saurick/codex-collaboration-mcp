import { watch } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { claimRun, readReceipt, resultSchema, saveReceipt, threadIdPattern } from './laboratory.mjs';

const outputSchema = {
  type: 'object', additionalProperties: false, required: ['labCode', 'rows', 'total'],
  properties: { labCode: { type: 'string' }, rows: { type: 'integer' }, total: { type: 'integer' } },
};
const prompt = '这是隔离测试。请实际执行 /bin/cat fixture.json 读取当前工作目录里的合成数据。将 quantities 三项求和。只返回 JSON 对象，含 labCode（用文件原值）、rows（数量项数）和 total（合计）。使用该文件作为唯一输入。';
const activeStatuses = new Set(['starting', 'running']);
const nativeFixtureCommand = /^(?:(?:\/bin\/)?(?:zsh|bash|sh) -l?c (?:'\/bin\/cat fixture\.json'|"\/bin\/cat fixture\.json"|\/bin\/cat fixture\.json)|\/bin\/cat fixture\.json)$/u;

function nativeTitle(createdAt) {
  const date = new Date(createdAt * 1000);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return `${parts.find(({ type }) => type === 'month').value}${parts.find(({ type }) => type === 'day').value}｜验证网页协作启动本机 Codex`;
}

export function makeRun(lab, connect) {
  let receipt = readReceipt(lab);
  let peer;
  let watchdog;
  let proof;
  let readingStarted = false;
  let commandSeen = false;
  let ownsRun = false;
  let nativeWritePending = false;
  const done = () => !activeStatuses.has(receipt.status);
  const current = () => {
    if (ownsRun) return receipt;
    const stored = readReceipt(lab);
    if (activeStatuses.has(stored.status) && Number.isInteger(stored.runnerPid)) {
      try { process.kill(stored.runnerPid, 0); }
      catch (error) {
        if (error.code === 'ESRCH') return { ...stored, status: 'unknown', reason: 'LOCAL_WORKER_EXITED' };
        throw error;
      }
    }
    return stored;
  };
  const record = (patch, step) => {
    const events = [...receipt.events, { step, at: new Date().toISOString() }];
    const next = { ...receipt, ...patch, events };
    saveReceipt(lab, next);
    receipt = next;
  };
  const finish = (status, details = {}, step = 'turn_terminal') => {
    if (done()) return;
    clearTimeout(watchdog);
    record({ status, ...details }, status === 'unknown' ? 'observation_ended' : step);
    peer?.close();
  };

  function notification({ method, params }) {
    if (!ownsRun || done() || !receipt.threadId || params?.threadId !== receipt.threadId) return;
    if (method === 'turn/started' && !receipt.turnId && threadIdPattern.test(params.turn?.id ?? '')) {
      record({ status: 'running', turnId: params.turn.id }, 'native_turn_started');
      return;
    }
    if (!receipt.turnId || (params.turnId ?? params.turn?.id) !== receipt.turnId) return;
    const item = params.item;
    const fixtureRead = item?.type === 'commandExecution' && item.cwd === lab.project && nativeFixtureCommand.test(item.command ?? '');
    if (method === 'item/started' && fixtureRead && !readingStarted) {
      readingStarted = true;
      record({}, 'fixture_read_started');
    }
    if (method === 'item/completed' && fixtureRead && !commandSeen && item.exitCode === 0 && item.aggregatedOutput === lab.fixtureText) {
      commandSeen = true;
      record({}, 'fixture_read_finished');
    }
    if (method === 'item/completed' && item?.type === 'agentMessage' && item.phase === 'final_answer') {
      proof = undefined;
      try {
        const answer = resultSchema.parse(JSON.parse(item.text));
        if (Object.entries(lab.expected).every(([key, value]) => answer[key] === value)) proof = answer;
      } catch {
        // Only the independently verified structured fixture result can leave the bridge.
      }
    }
    if (method === 'turn/completed') {
      const status = params.turn?.status;
      if (status === 'completed' && proof && commandSeen) {
        finish('completed', { result: proof, reason: null });
      } else if (['completed', 'failed', 'interrupted'].includes(status)) {
        finish(status === 'interrupted' ? status : 'failed', {
          reason: status === 'completed' ? 'FIXTURE_PROOF_MISSING' : 'NATIVE_TURN_INCOMPLETE',
        });
      } else {
        finish('unknown', { reason: 'NATIVE_TERMINAL_UNCONFIRMED' });
      }
    }
  }

  async function start() {
    if (!claimRun(lab)) return current();
    record({ status: 'starting', runnerPid: process.pid }, 'launch_requested');
    ownsRun = true;
    const disconnected = () => {
      if (nativeWritePending || receipt.turnId) finish('unknown', { reason: 'LOCAL_CONNECTION_CLOSED' });
    };
    try {
      peer = await connect(notification, disconnected);
      nativeWritePending = true;
      const native = await peer.request('thread/start', {
        cwd: lab.project, permissions: lab.profile, approvalPolicy: 'never', ephemeral: false,
      });
      nativeWritePending = false;
      const threadId = native.thread?.id;
      if (!threadIdPattern.test(threadId ?? '') || native.cwd !== lab.project || native.thread.cwd !== lab.project || native.thread.ephemeral !== false
        || native.activePermissionProfile?.id !== lab.profile || native.approvalPolicy !== 'never'
        || native.sandbox?.type !== 'readOnly' || native.sandbox.networkAccess !== false) {
        throw new Error('NATIVE_THREAD_SCOPE_MISMATCH');
      }
      const name = nativeTitle(native.thread.createdAt);
      record({ threadId, name }, 'native_thread_created');
      await peer.request('thread/name/set', { threadId, name });
      watchdog = setTimeout(() => finish('unknown', { reason: 'LAB_DEADLINE_REACHED' }), 240_000);
      watchdog.unref();
      nativeWritePending = true;
      const { turn } = await peer.request('turn/start', {
        threadId, input: [{ type: 'text', text: prompt }], outputSchema,
      });
      if (!threadIdPattern.test(turn?.id ?? '') || (receipt.turnId && receipt.turnId !== turn.id)) {
        throw new Error('NATIVE_TURN_ID_MISMATCH');
      }
      nativeWritePending = false;
      if (!receipt.turnId && !done()) record({ status: 'running', turnId: turn.id }, 'native_turn_accepted');
    } catch (error) {
      const reason = /^(?:APP_SERVER_|NATIVE_)[A-Za-z0-9_/]+$/u.test(error.message) ? error.message : 'LAB_START_FAILED';
      finish(nativeWritePending ? 'unknown' : 'failed', { reason }, 'launch_failed');
    }
    return receipt;
  }

  async function progress(waitSeconds = 0, offset) {
    const before = current();
    if (offset > before.events.length) throw new Error('CURSOR_MISMATCH');
    if (waitSeconds && activeStatuses.has(before.status) && !(offset < before.events.length)) {
      const signal = new AbortController();
      try {
        const changed = new Promise((resolve, reject) => {
          const check = () => {
            try {
              const last = current();
              if (last.events.length !== before.events.length || last.status !== before.status) resolve();
            } catch (error) { reject(error); }
          };
          const watcher = watch(lab.root, { signal: signal.signal, persistent: false }, (_type, filename) => {
            if (!filename || filename === 'receipt.json') check();
          });
          watcher.once('error', reject);
          check();
        });
        await Promise.race([changed, sleep(waitSeconds * 1000, undefined, { signal: signal.signal })]);
      } finally {
        signal.abort();
      }
    }
    return current();
  }

  function result() {
    const last = current();
    return last.status === 'completed' ? last : {
      status: last.status, labCode: last.labCode, threadId: last.threadId, turnId: last.turnId, reason: last.reason,
    };
  }

  return { start, progress, result };
}
