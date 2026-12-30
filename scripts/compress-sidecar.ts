import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gzipSync } from 'node:zlib';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: bun run scripts/compress-sidecar.ts <input> <output>');
  process.exit(1);
}

const source = readFileSync(input);
const compressed = gzipSync(source, { level: 9 });
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, compressed);

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
console.log(`Compressed daemon sidecar: ${mb(source.byteLength)} -> ${mb(compressed.byteLength)}`);
