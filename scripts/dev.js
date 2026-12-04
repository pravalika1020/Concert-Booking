import { spawn } from 'node:child_process';

const server = spawn(process.execPath, ['src/server.js'], { stdio: 'inherit' });
const vite = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

function shutdown(code = 0) {
  server.kill();
  vite.kill();
  process.exit(code);
}

server.on('exit', (code) => shutdown(code ?? 0));
vite.on('exit', (code) => shutdown(code ?? 0));
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
