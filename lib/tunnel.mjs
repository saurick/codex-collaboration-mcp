import { spawn, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFrozen } from "./policy.mjs";
import { snapshotSelector } from "./server.mjs";
import { readTunnelHealth, verifyTunnelHealth, assertIdle } from "./tunnel-health.mjs";

const cli = fileURLToPath(new URL("../bin/codex-collaboration-mcp.mjs", import.meta.url));
const profileName = "tunnel.yaml";
const pidFile = "tunnel.pid";

function safePath(name) {
  if (!path.isAbsolute(name) || !/^[\p{L}\p{M}\p{N} ./_@+-]+$/u.test(name)) {
    throw new Error("Use a simple absolute path for the tunnel installation and profile.");
  }
  return name;
}

function profile(config, id) {
  if (!/^tunnel_[a-f0-9]{32}$/u.test(id)) throw new Error("A valid tunnel ID is required.");
  const state = safePath(config.stateDirectory);
  const command = [process.execPath, cli, config.profile].map(safePath)
    .map((part) => part.includes(" ") ? '"' + part + '"' : part);
  command.splice(2, 0, "serve");
  return {
    config_version: 1, admin_ui: { open_browser: false },
    control_plane: { tunnel_id: id, base_url: "https://api.openai.com", api_key: "file:" + path.join(state, "runtime.key") },
    health: { listen_addr: "127.0.0.1:0", url_file: path.join(state, "tunnel.url") },
    log: { file: path.join(state, "tunnel.log"), format: "json", level: "info" },
    mcp: { commands: [{ channel: "main", command: command.join(" ") }] },
  };
}

function find(name) {
  for (const dir of process.env.PATH.split(path.delimiter).filter(path.isAbsolute)) {
    const file = path.join(dir, name);
    try { accessSync(file, constants.X_OK); } catch { continue; }
    return safePath(file);
  }
  throw new Error("Missing executable on PATH: " + name);
}

function service(config, searchPath) {
  const label = "local.codex-collaboration." + config.profileId.slice(0, 20);
  const args = [process.execPath, cli, "tunnel", config.profile, "run"];
  if (process.platform === "darwin") {
    return { name: label + ".plist", content: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((arg) => "<string>" + arg + "</string>").join("")}</array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${searchPath}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
</dict></plist>
` };
  }
  if (process.platform !== "linux") throw new Error("Supported services: launchd and systemd user units.");
  return { name: label + ".service", content: `[Unit]
Description=Codex collaboration tunnel
[Service]
ExecStart=${args.map((arg) => JSON.stringify(arg)).join(" ")}
Environment="PATH=${searchPath}"
Restart=on-failure
RestartSec=30
UMask=0077
[Install]
WantedBy=default.target
` };
}

function writeOnce(state, name, content) {
  const file = path.join(state, name);
  try {
    writeFileSync(file, content, { flag: "wx", mode: 0o400 });
  } catch (error) {
    if (error.code !== "EEXIST" || readFrozen(state, name, 32768).toString() !== content) {
      throw new Error("Existing file differs or is unsafe. Keep it for inspection: " + name);
    }
  }
  return file;
}

function readPid(state) {
  const text = readFrozen(state, pidFile, 12).toString();
  if (!/^[1-9]\d{0,9}$/u.test(text)) throw new Error("Invalid tunnel process file.");
  return Number(text);
}

export async function tunnel(config, args) {
  const [action, id] = args;
  const state = config.stateDirectory;
  if (args.length !== (action === "prepare" ? 2 : 1) || !["prepare", "check", "run", "service"].includes(action)) {
    throw new Error("Expected prepare <tunnel-id>, check, run or service.");
  }
  snapshotSelector(config)();
  if (action === "prepare") {
    const file = writeOnce(state, profileName, JSON.stringify(profile(config, id), null, 2) + "\n");
    return { file, channel: "main", started: false };
  }
  const raw = readFrozen(state, profileName, 32768).toString();
  const expected = profile(config, JSON.parse(raw).control_plane?.tunnel_id);
  if (raw !== JSON.stringify(expected, null, 2) + "\n") throw new Error("Tunnel configuration changed. Check the profile binding.");
  if (action === "check") {
    const pid = readPid(state);
    const health = readTunnelHealth(state, pid, "tunnel.url");
    const lastPoll = verifyTunnelHealth(health);
    let idle = true;
    try { assertIdle(health); } catch { idle = false; }
    return { ready: true, pid, lastPoll, idle };
  }
  const client = find("tunnel-client");
  const required = config.mode === "git" ? [client, find("git"), find("gitleaks"), find("rg")] : [client, find("rg")];
  const searchPath = [...new Set([...required.map((entry) => path.dirname(entry)), "/usr/bin", "/bin"])].join(":");
  if (action === "service") {
    const { name, content } = service(config, searchPath);
    return { file: writeOnce(state, name, content), installed: false };
  }
  if (!readFrozen(state, "runtime.key", 4096).toString().trim()) throw new Error("Missing runtime key.");
  const params = ["--profile-file", path.join(state, profileName)];
  // Do not let inherited flags redirect credentials or change the server command.
  const options = { cwd: state, stdio: "ignore", env: { HOME: process.env.HOME, PATH: searchPath,
    TUNNEL_CLIENT_STATE_DIR: state, TUNNEL_CLIENT_PROFILE_DIR: state, GIT_OPTIONAL_LOCKS: "0" } };
  if (spawnSync(client, ["doctor", ...params], { ...options, timeout: 15000 }).status !== 0) {
    throw new Error("tunnel-client doctor failed. Check the private profile and runtime key.");
  }
  const lock = path.join(state, pidFile);
  // Reserve before starting the poller. A crash leaves a marker for manual inspection.
  const reservation = openSync(lock, "wx", 0o400);
  const child = spawn(client, ["run", ...params], options);
  const stop = () => child.kill("SIGTERM");
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => code === 0 || ["SIGINT", "SIGTERM"].includes(signal)
        ? resolve() : reject(new Error("Tunnel stopped. Check the private log.")));
      child.once("spawn", () => {
        try {
          writeFileSync(reservation, String(child.pid));
        } catch (error) { stop(); reject(error); }
      });
    });
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    const held = fstatSync(reservation, { bigint: true });
    closeSync(reservation);
    const current = lstatSync(lock, { bigint: true, throwIfNoEntry: false });
    if (current?.dev === held.dev && current.ino === held.ino && current.ctimeNs === held.ctimeNs) unlinkSync(lock);
  }
}
