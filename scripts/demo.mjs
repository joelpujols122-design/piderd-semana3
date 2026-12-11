import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const children = [
  spawn(process.execPath, ['server/index.mjs'], { cwd: app, stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/@angular/cli/bin/ng.js', 'serve', '--host', '127.0.0.1', '--port', '8105', '--proxy-config', 'proxy.conf.json'], { cwd: app, stdio: 'inherit' }),
];
const stop = () => children.forEach(child => child.kill());
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
children.forEach(child => child.on('exit', stop));
