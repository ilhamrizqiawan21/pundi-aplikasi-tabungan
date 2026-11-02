// Penentuan URL yang sah untuk halaman aplikasi (NFR-07). Sengaja tidak mengimpor electron agar mudah diuji.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface TrustedConfig {
  /** Berkas index.html aplikasi (mode terpaket). */
  indexFile: string;
  /** URL server Vite; hanya diisi saat pengembangan. */
  devServerUrl?: string;
}

const PUNDI_APP_HOST = 'app';

function isTrustedPundiAppOrigin(parsed: URL): boolean {
  return (
    parsed.protocol === 'pundi-app:' &&
    parsed.hostname === PUNDI_APP_HOST &&
    parsed.port === '' &&
    parsed.username === '' &&
    parsed.password === ''
  );
}

function stripQueryHash(u: URL): string {
  return `${u.origin === 'null' ? u.protocol + '//' : u.origin}${u.pathname}`;
}

export function isTrustedUrl(url: string, cfg: TrustedConfig): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol === 'file:') {
    // Hanya index.html aplikasi, bukan sembarang berkas lokal.
    return stripQueryHash(parsed) === stripQueryHash(pathToFileURL(cfg.indexFile));
  }

  if (parsed.protocol === 'pundi-app:') {
    return isTrustedPundiAppOrigin(parsed);
  }

  if (cfg.devServerUrl) {
    try {
      return parsed.origin === new URL(cfg.devServerUrl).origin;
    } catch {
      return false;
    }
  }

  return false;
}

/** Memetakan aset dari pundi-app ke dist tanpa mengizinkan path keluar dari root aplikasi. */
export function resolvePundiAppAsset(url: string, distDir: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!isTrustedPundiAppOrigin(parsed)) return null;

  let relative: string;
  try {
    relative = decodeURIComponent(parsed.pathname).replace(/^[/\\]+/, '');
  } catch {
    return null;
  }
  if (relative.includes('\0')) return null;

  const root = path.resolve(distDir);
  const candidate = path.resolve(root, relative || 'index.html');
  const fromRoot = path.relative(root, candidate);
  if (fromRoot === '..' || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) return null;
  return candidate;
}

/** Pengirim IPC sah bila berasal dari frame teratas yang memuat halaman aplikasi. */
export function isTrustedSender(
  frame: { url: string; parent: unknown } | null | undefined,
  cfg: TrustedConfig
): boolean {
  if (!frame) return false;
  if (frame.parent) return false;
  return isTrustedUrl(frame.url, cfg);
}
