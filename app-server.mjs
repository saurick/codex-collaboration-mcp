import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const featureNames = [
  'apps', 'plugins', 'hooks', 'memories', 'browser_use', 'browser_use_external', 'in_app_browser',
  'computer_use', 'multi_agent_v2', 'mcp_2026_07_28', 'agent_message_board',
];

export function filesystemProfile(lab) {
  return { ':root': 'deny', ':minimal': 'read', ':tmpdir': 'deny', ':slash_tmp': 'deny', '/private/tmp': 'deny', [lab.project]: 'read' };
}

function appArgs(lab, servers = []) {
  const files = Object.entries(filesystemProfile(lab)).map(([file, access]) => `${JSON.stringify(file)}=${JSON.stringify(access)}`).join(',');
  return [
    'app-server', '--listen', 'stdio://',
    '-c', `default_permissions=${JSON.stringify(lab.profile)}`,
    '-c', `permissions.${lab.profile}.filesystem={${files}}`,
    '-c', `permissions.${lab.profile}.network.enabled=false`,
    '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', 'shell_environment_policy.inherit="none"', '-c', 'agents.enabled=false',
    ...featureNames.flatMap((feature) => ['--disable', feature]),
    ...(servers.length ? ['-c', `mcp_servers={${servers.map((name) => `${JSON.stringify(name)}={enabled=false}`).join(',')}}`] : []),
  ];
}

function openPeer(executable, lab, servers, onNotification, onClose) {
  const allowedEnvironment = ['HOME', 'USER', 'LOGNAME', 'PATH', 'LANG', 'LC_ALL', 'TMPDIR'];
  const env = Object.fromEntries(allowedEnvironment.filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  const child = spawn(executable, appArgs(lab, servers), {
    cwd: lab.project, env: { ...env, GIT_OPTIONAL_LOCKS: '0' }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const requests = new Map();
  let nextId = 1;
  let closed = false;
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  const reader = createInterface({ input: child.stdout });
  const close = () => {
    if (closed) return;
    closed = true;
    reader.close();
    child.kill();
    for (const { timer, reject } of requests.values()) {
      clearTimeout(timer);
      reject(new Error('APP_SERVER_CLOSED'));
    }
    requests.clear();
    onClose();
  };
  child.on('error', close);
  child.on('exit', close);
  child.stdin.on('error', close);
  reader.on('line', (line) => {
    try {
      const message = JSON.parse(line);
      if (message.method) {
        if (message.id !== undefined) {
          // No approval, permission, input, or external tool requests are delegated.
          send({ id: message.id, error: { code: -32601, message: 'This lab client does not answer server requests.' } });
        } else {
          onNotification(message);
        }
        return;
      }
      const pending = requests.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      requests.delete(message.id);
      if (message.error) pending.reject(new Error(`APP_SERVER_${pending.method}_FAILED`));
      else pending.resolve(message.result);
    } catch {
      close();
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('APP_SERVER_CLOSED'));
    const id = nextId++;
    const timer = setTimeout(() => {
      requests.delete(id);
      reject(new Error(`APP_SERVER_${method}_TIMEOUT`));
    }, 20_000);
    requests.set(id, { timer, resolve, reject, method });
    send({ id, method, params });
  });
  return { close, request, send };
}

async function initialize(peer) {
  await peer.request('initialize', {
    clientInfo: { name: 'codex-collaboration-lab', title: 'Codex Collaboration Lab', version: '0.2.0' },
    capabilities: { experimentalApi: true },
  });
  peer.send({ method: 'initialized' });
}

export async function connectCodex(executable, lab, onNotification, onClose) {
  // config/read starts no thread. Disable all inherited MCP servers before starting one.
  const discovery = openPeer(executable, lab, [], () => {}, () => {});
  let names;
  try {
    await initialize(discovery);
    const { config } = await discovery.request('config/read', { cwd: lab.project });
    names = Object.keys(config.mcp_servers ?? {});
  } finally {
    discovery.close();
  }
  const peer = openPeer(executable, lab, names, onNotification, onClose);
  try {
    await initialize(peer);
    const { config } = await peer.request('config/read', { cwd: lab.project });
    const profile = config.permissions?.[lab.profile];
    const files = filesystemProfile(lab);
    const { glob_scan_max_depth: globDepth, ...configuredFiles } = profile?.filesystem ?? {};
    const proven = profile && !profile.extends && !profile.credentials && !Object.keys(profile.workspace_roots ?? {}).length
      && globDepth == null && Object.keys(configuredFiles).length === Object.keys(files).length
      && Object.entries(files).every(([file, access]) => configuredFiles[file] === access) && profile.network?.enabled === false;
    if (!proven || config.default_permissions !== lab.profile) throw new Error('APP_SERVER_FILESYSTEM_SCOPE_FAILED');
    if (config.agents?.enabled !== false || config.approval_policy !== 'never' || config.web_search !== 'disabled'
      || config.shell_environment_policy?.inherit !== 'none' || featureNames.some((name) => config.features?.[name] !== false)) {
      throw new Error('APP_SERVER_FEATURE_SCOPE_FAILED');
    }
    if (Object.values(config.mcp_servers ?? {}).some((server) => server.enabled !== false)) {
      throw new Error('APP_SERVER_MCP_SCOPE_FAILED');
    }
    const { data } = await peer.request('permissionProfile/list', { cwd: lab.project });
    if (!data?.some((profile) => profile.id === lab.profile && profile.allowed === true)) throw new Error('APP_SERVER_PROFILE_NOT_ALLOWED');
    return peer;
  } catch (error) {
    peer.close();
    throw error;
  }
}
