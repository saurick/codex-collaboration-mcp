import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const fixtureSchema = z.object({ labCode: z.string().regex(/^LAB-[a-f0-9]{12}$/), quantities: z.array(z.number().int().min(1).max(99)).length(3) }).strict();
export const resultSchema = z.object({ labCode: z.string().regex(/^LAB-[a-f0-9]{12}$/), rows: z.literal(3), total: z.number().int().min(3).max(297) }).strict();
export const threadIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

export function prepareLab(target) {
  const root = path.resolve(target);
  if (realpathSync(path.dirname(root)) !== path.dirname(root)) throw new Error('Use the real path of the parent directory.');
  mkdirSync(root, { mode: 0o700 });
  const project = path.join(root, 'project');
  mkdirSync(project, { mode: 0o700 });
  const fixture = { labCode: `LAB-${randomBytes(6).toString('hex')}`, quantities: Array.from({ length: 3 }, () => randomInt(11, 90)) };
  writeFileSync(path.join(project, 'fixture.json'), JSON.stringify(fixture, null, 2) + '\n', { flag: 'wx', mode: 0o400 });
  return root;
}

export function loadLab(target) {
  const root = path.resolve(target);
  const project = path.join(root, 'project');
  for (const folder of [root, project]) {
    const stat = lstatSync(folder);
    if (!stat.isDirectory() || realpathSync(folder) !== folder || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
      throw new Error('The lab directories must be private and use canonical paths.');
    }
  }
  const source = path.join(project, 'fixture.json');
  const file = lstatSync(source);
  if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid() || (file.mode & 0o377) !== 0 || file.size > 512) {
    throw new Error('The fixture must be one private read-only local file.');
  }
  const fixtureText = readFileSync(source, 'utf8');
  const fixture = fixtureSchema.parse(JSON.parse(fixtureText));
  const expected = { labCode: fixture.labCode, rows: fixture.quantities.length, total: fixture.quantities.reduce((sum, quantity) => sum + quantity, 0) };
  return { root, project, fixtureText, expected, profile: `codex-collaboration-${fixture.labCode.slice(4)}` };
}

export function readReceipt(lab) {
  try {
    return JSON.parse(readFileSync(path.join(lab.root, 'receipt.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const empty = { status: 'ready', labCode: lab.expected.labCode, events: [] };
    if (existsSync(path.join(lab.root, 'start.claim'))) {
      return { ...empty, status: 'unknown', reason: 'LAUNCH_RECEIPT_MISSING' };
    }
    return empty;
  }
}

export function claimRun(lab) {
  try {
    // The private, exclusive reservation survives disconnection and process restart.
    writeFileSync(path.join(lab.root, 'start.claim'), 'claimed\n', { mode: 0o600, flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

export function saveReceipt(lab, receipt) {
  const pending = path.join(lab.root, `.receipt-${randomUUID()}`);
  try {
    writeFileSync(pending, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(pending, path.join(lab.root, 'receipt.json'));
  } finally {
    rmSync(pending, { force: true });
  }
}
