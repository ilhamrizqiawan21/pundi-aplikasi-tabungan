import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeCommand = process.execPath;
const electronCommand = path.join(repoDir, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron');
const viteCli = path.join(repoDir, 'node_modules', 'vite', 'bin', 'vite.js');
const typeScriptCli = path.join(repoDir, 'node_modules', 'typescript', 'bin', 'tsc');
const esbuildCli = path.join(repoDir, 'node_modules', 'esbuild', 'bin', 'esbuild');
const devServerUrl = 'http://127.0.0.1:5173';
const devDataDir = path.join(repoDir, '.pundi-dev-data');

let viteProcess;
let electronProcess;
let shuttingDown = false;

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repoDir,
      env,
      stdio: 'inherit',
      shell: false,
    });

    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} berhenti dengan kode ${code ?? signal}`));
      }
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForDevServer(child) {
  const batasWaktu = Date.now() + 30_000;

  while (Date.now() < batasWaktu) {
    if (child.exitCode !== null) {
      throw new Error('Server Vite berhenti sebelum siap.');
    }

    try {
      const response = await fetch(devServerUrl);
      if (response.ok) return;
    } catch {
      // Vite masih memulai server.
    }

    await sleep(250);
  }

  throw new Error(`Server Vite tidak siap dalam 30 detik: ${devServerUrl}`);
}

function hentikanProses() {
  if (shuttingDown) return;
  shuttingDown = true;
  viteProcess?.kill();
  electronProcess?.kill();
}

async function main() {
  console.log('Menyiapkan binary SQLite untuk Electron...');
  await run(nodeCommand, [path.join(repoDir, 'scripts', 'native.mjs'), 'electron']);

  console.log('Membangun main process dan preload...');
  await run(nodeCommand, [typeScriptCli, '-p', path.join(repoDir, 'tsconfig.node.json')]);
  await run(nodeCommand, [esbuildCli, 'src/preload/index.ts', '--bundle', '--platform=node', '--format=cjs', '--external:electron', '--outfile=dist-electron/preload/index.cjs']);

  viteProcess = spawn(nodeCommand, [viteCli, '--host', '127.0.0.1'], {
    cwd: repoDir,
    env: process.env,
    stdio: 'inherit',
    shell: false,
  });

  await waitForDevServer(viteProcess);

  console.log(`Membuka Pundi dalam mode dev: ${devServerUrl}`);
  electronProcess = spawn(electronCommand, ['.', `--user-data-dir=${devDataDir}`], {
    cwd: repoDir,
    env: { ...process.env, VITE_DEV_SERVER_URL: devServerUrl },
    stdio: 'inherit',
    shell: false,
  });

  await new Promise((resolve, reject) => {
    electronProcess.once('error', reject);
    electronProcess.once('exit', (code, signal) => {
      if (code === 0 || signal === 'SIGTERM' || signal === 'SIGINT') {
        resolve();
      } else {
        reject(new Error(`Electron berhenti dengan kode ${code ?? signal}`));
      }
    });
  });
}

process.once('SIGINT', () => {
  hentikanProses();
});
process.once('SIGTERM', () => {
  hentikanProses();
});

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    hentikanProses();
  });
