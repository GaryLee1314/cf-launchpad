// 本地开发一键并发启动脚本（Hono 后端 API + Vite 前端界面）
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

const viteCli = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

const server = spawn(
  process.execPath,
  ['--watch', '--import', 'tsx', 'src/server/dev.ts'],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

const client = spawn(
  process.execPath,
  [viteCli, '--host', '127.0.0.1'],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);

server.stdout.on('data', (d) => process.stdout.write(d));
server.stderr.on('data', (d) => process.stderr.write(d));
client.stdout.on('data', (d) => process.stdout.write(d));
client.stderr.on('data', (d) => process.stderr.write(d));

// 统一退出清理子进程
function shutdown() {
  if (!server.killed) server.kill(isWin ? undefined : 'SIGTERM');
  if (!client.killed) client.kill(isWin ? undefined : 'SIGTERM');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
