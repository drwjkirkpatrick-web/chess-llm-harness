// server_manager.mjs — launch/stop llama.cpp llama-server for one model.
// Follows the jetson-llm-launch rules:
//  - GGML_CUDA_ENABLE_UNIFIED_MEMORY=1 + GGML_CUDA_NO_PINNED=1 always
//  - detached spawn (setsid-equivalent) so the server outlives this call
//    and escapes the ~3.7-4 GB hermes-worker memcg cap
//  - verify with /v1/models, then scan the log for 'failed to allocate'
//  - kill by process group (-pgid), never a self-matching pattern
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import os from 'node:os';
import { waitHealthy, sleep } from './llm_client.mjs';

const HOME = os.homedir();

export async function startServer(modelCfg, { logFile = null } = {}) {
  const logPath = logFile ?? `${HOME}/projects/chess-llm-harness/logs/server-${modelCfg.alias}-${Date.now()}.log`;
  const fd = openSync(logPath, 'w');
  const env = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME,
    GGML_CUDA_ENABLE_UNIFIED_MEMORY: '1',
    GGML_CUDA_NO_PINNED: '1',
  };
  const args = [
    `${HOME}/llama.cpp/build/bin/llama-server`,
    '-m', modelCfg.path.replace('~', HOME),
    '--alias', modelCfg.alias,
    '--host', '127.0.0.1', '--port', String(modelCfg.port),
    '-ngl', '99',
    '-c', String(modelCfg.ctx ?? 4096),
    '-ctk', modelCfg.kv ?? 'f16', '-ctv', modelCfg.kv ?? 'f16',
    '-b', String(modelCfg.batch ?? 256), '-ub', String(modelCfg.batch ?? 256),
    '-fa', 'on', '--jinja', '--fit', 'off', '-np', '1', '-t', '6',
  ];
  const proc = spawn(args[0], args.slice(1), {
    env,
    detached: true,          // new session == setsid: escapes worker memcg scope
    stdio: ['ignore', fd, fd],
  });
  proc.unref();
  const health = await waitHealthy(modelCfg.port, { logPath, maxWaitS: 180 });
  if (!health.ok) {
    try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
    throw new Error(`server up failed for ${modelCfg.alias}: ${health.reason} (log: ${logPath})`);
  }
  // native trained context: refusing over-context launches is what keeps
  // "a truncated test isn't useful" from becoming "a hallucinated test".
  let nativeCtx = null;
  try {
    const { readFile } = await import('node:fs/promises');
    const log = await readFile(logPath, 'utf8');
    const m = log.match(/n_ctx_train\s*=\s*(\d+)/);
    if (m) nativeCtx = parseInt(m[1], 10);
  } catch {}
  return { pid: proc.pid, port: modelCfg.port, logPath, nativeCtx, requestedCtx: modelCfg.ctx ?? 0 };
}

export async function stopServer(handle) {
  if (!handle?.pid) return;
  try {
    process.kill(-handle.pid, 'SIGTERM'); // negative pid == whole process group
  } catch { /* already gone */ }
  // Wait for the port to actually free (GPU memory release lags process death)
  for (let i = 0; i < 16; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${handle.port}/v1/models`, { signal: AbortSignal.timeout(800) });
      if (r.status >= 400 || !r.ok) break;
    } catch { break; } // connection refused == port free
    await sleep(1000);
  }
}
