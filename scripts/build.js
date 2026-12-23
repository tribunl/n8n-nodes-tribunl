'use strict';

// Plain JavaScript staging build: copy src/ to dist/ so the n8n
// metadata in package.json points at compiled-output paths, the
// same layout a TypeScript build would emit. No dependencies.

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(src, dist, { recursive: true });
console.log('Built dist/ from src/.');
