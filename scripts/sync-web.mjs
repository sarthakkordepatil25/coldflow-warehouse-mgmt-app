import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const srcDir = path.join(projectRoot, 'web', 'twin');
const outDir = path.join(projectRoot, 'www');

if (!fs.existsSync(srcDir)) {
  console.error('Source web directory not found:', srcDir);
  process.exit(1);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(srcDir, outDir, { recursive: true });

console.log(`Synced shared ColdFlow web assets: ${srcDir} -> ${outDir}`);
