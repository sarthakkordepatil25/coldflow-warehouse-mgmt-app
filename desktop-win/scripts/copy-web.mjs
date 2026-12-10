import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopRoot, '..');
const srcWeb = path.join(repoRoot, 'web', 'twin');
const destWeb = path.join(desktopRoot, 'web');

if (!fs.existsSync(srcWeb)) {
  console.error('Missing shared web directory:', srcWeb);
  process.exit(1);
}

fs.rmSync(destWeb, { recursive: true, force: true });
fs.mkdirSync(destWeb, { recursive: true });
fs.cpSync(srcWeb, destWeb, { recursive: true });

console.log(`Copied shared web UI into desktop bundle: ${srcWeb} -> ${destWeb}`);
