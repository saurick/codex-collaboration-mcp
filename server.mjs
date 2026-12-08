import { realpathSync } from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { connectCodex } from './app-server.mjs';
import { loadLab } from './laboratory.mjs';
import { makeRun } from './run.mjs';

const [, , target, codexPath, ...extra] = process.argv;
if (!target || !codexPath || !path.isAbsolute(codexPath) || extra.length) throw new Error('Usage: node server.mjs <private-lab-dir> <absolute-codex-executable>');
const executable = realpathSync(codexPath);
const lab = loadLab(target);
const run = makeRun(lab, (onNotification, onClose) => connectCodex(executable, lab, onNotification, onClose));
const server = new McpServer({ name: 'codex-collaboration-lab', version: '0.2.0' }, {
  instructions: '仅在用户交办时启动一轮合成测试。观察进度时复用 cursor，运行中可等待。completed 后读取结果。unknown 表示原生终态未核实。',
});
const readonly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const reply = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const cursorSyntax = /^LAB-[a-f0-9]{12}:(?:0|[1-9]\d{0,14})$/u;
const invalidCursor = () => ({ ...reply({ error: 'CURSOR_MISMATCH', recovery: '省略 cursor 重新读取本轮完整进度。' }), isError: true });

function progressReply({ status, labCode, threadId, name, turnId, events, reason }, offset) {
  const cursor = `${labCode}:${events.length}`;
  if (offset === undefined) return reply({ status, labCode, threadId, name, turnId, reason, events, cursor });
  const delta = events.slice(offset);
  const ids = delta.length ? { threadId, name, turnId } : {};
  return reply({ status, cursor, events: delta, ...ids, ...(reason ? { reason } : {}) });
}
server.registerTool('start_codex_lab', {
  title: '启动本机 Codex 测试会话',
  description: '在获准的固定合成测试目录启动这轮唯一的本机 Codex 会话。返回真实线程与任务状态。重复调用读取同一轮回执。',
  inputSchema: z.object({}).strict(), annotations: { ...readonly, readOnlyHint: false },
}, async () => progressReply(await run.start()));
server.registerTool('observe_codex_lab', {
  title: '查看本机 Codex 测试进度',
  description: '省略 cursor 读取完整进度。复用上次的 cursor 只返回新增阶段。追平进度且运行中才等待，最多 12 秒。',
  inputSchema: z.object({
    waitSeconds: z.number().int().min(0).max(12).optional(),
    cursor: z.string().regex(cursorSyntax).optional(),
  }).strict(), annotations: readonly,
}, async ({ waitSeconds, cursor }) => {
  const [labCode, count] = cursor?.split(':') ?? [];
  if (cursor && labCode !== lab.expected.labCode) return invalidCursor();
  const offset = cursor ? Number(count) : undefined;
  try {
    return progressReply(await run.progress(waitSeconds, offset), offset);
  } catch (error) {
    if (error.message === 'CURSOR_MISMATCH') return invalidCursor();
    throw error;
  }
});
server.registerTool('read_codex_lab_result', {
  title: '读取本机 Codex 测试结果',
  description: '读取这轮测试的终态与核对通过的合成数据结果。',
  inputSchema: z.object({}).strict(), annotations: readonly,
}, () => {
  const { status, labCode, threadId, turnId, reason, result } = run.result();
  return reply({ status, labCode, threadId, turnId, reason, result });
});
await server.connect(new StdioServerTransport());
