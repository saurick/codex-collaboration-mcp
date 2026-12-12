import { execFileSync } from "node:child_process";
import { fileStat, readRegular } from "./policy.mjs";

export function tunnelPID(job, agentPath, launcher) {
  const lines = job.split("\n").map((line) => line.trim());
  if (!lines.includes(`path = ${agentPath}`) || !lines.includes(`program = ${launcher}`)) {
    throw new Error("同名登录任务与本机启动器不匹配，已保留原任务。");
  }
  const pid = lines.find((line) => /^pid = [1-9]\d*$/u.test(line));
  if (lines.includes("state = running") && !pid) throw new Error("无法核对运行中隧道的进程号。");
  return pid && lines.includes("state = running") ? Number(pid.slice(6)) : null;
}

export function loginEnabled(output, label) {
  const lines = output.trim().split("\n").map((line) => line.trim());
  const override = lines.find((line) => line.startsWith(`"${label}"`));
  if (lines[0] !== "disabled services = {" || lines.at(-1) !== "}" ||
      (override && !/ => (enabled|disabled)$/u.test(override))) {
    throw new Error("无法核对 macOS 的登录启动开关。");
  }
  return !override?.endsWith("=> disabled");
}

// An old URL file may survive logout and its port may belong to another process.
export function healthEndpoint(origin, listeners) {
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/u.exec(origin)?.[1];
  if (!port || Number(port) > 65535 || !listeners.split("\n").includes(`n127.0.0.1:${port}`)) {
    throw new Error("健康检查端口与当前隧道进程不匹配。");
  }
  return `${origin}/health?details=true`;
}

export function readTunnelHealth(state, pid, relative) {
  const file = fileStat(state, relative);
  const origin = readRegular(file, 256).toString("utf8").trim();
  const options = { encoding: "utf8", timeout: 3_000, maxBuffer: 128 * 1024, stdio: ["ignore", "pipe", "pipe"] };
  let listeners;
  try {
    listeners = execFileSync(process.platform === "darwin" ? "/usr/sbin/lsof" : "/usr/bin/lsof",
      ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-Fn"], options);
  } catch {
    throw new Error("未找到当前隧道进程的监听端口。");
  }
  const url = healthEndpoint(origin, listeners);
  try {
    return JSON.parse(execFileSync("/usr/bin/curl",
      ["--disable", "--noproxy", "*", "--fail", "--silent", "--max-time", "2", url], options));
  } catch {
    throw new Error("无法读取本机隧道的健康状态。");
  }
}

export function assertIdle({ components }) {
  if (components?.queue?.details?.depth !== 0 || components?.dispatcher?.details?.active !== 0 ||
      components?.["response-delivery"]?.details?.in_progress !== 0) {
    throw new Error("隧道仍有请求或无法确认空闲，稍后再升级登录项。");
  }
}

export function verifyTunnelHealth(health, now = Date.now()) {
  const mcp = health.components?.mcp;
  const poll = health.components?.["control-plane"];
  const details = poll?.details;
  const status = details?.http_status;
  if (status === 401 || status === 403) {
    throw new Error(`隧道轮询返回 HTTP ${status}，请核对运行密钥与 Tunnels Read + Use 权限。`, { cause: status });
  }
  // No protocol exchange is observable until the first caller uses this child.
  const serving = mcp?.status === "ok" || (mcp?.status === "unknown" && mcp.state === "not_observed");
  if (health.live !== true || health.ready !== true || mcp?.details?.child_state !== "running" ||
      mcp.details.transport !== "stdio" || !serving) {
    throw new Error("本机 MCP 子进程尚未就绪，请检查启动日志。");
  }
  // The client reports status=ok indefinitely after its last good poll, even if polling stops.
  const age = now - Date.parse(details?.last_success);
  const deadline = details?.deadline_seconds;
  if (poll?.status !== "ok" || !["polling", "idle"].includes(poll.state) || status >= 400 ||
      details?.consecutive_failures !== 0 || !Number.isFinite(deadline) || deadline <= 0 ||
      !Number.isFinite(age) || age < 0 || age >= deadline * 2_000) {
    const detail = Number.isInteger(status) && status >= 400 ? `，HTTP ${status}` : "";
    throw new Error(`尚未确认 OpenAI 隧道近期轮询成功${detail}，请检查隧道日志。`);
  }
  return details.last_success;
}
