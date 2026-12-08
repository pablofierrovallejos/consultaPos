// Genera la información de versión antes de cada build/serve (hooks prebuild y prestart).
//   - src/environments/version.ts : se importa en la app y se muestra en el pie de página
//   - src/assets/version.json     : consultable en http://<host>:8080/assets/version.json
// Dentro de Docker no hay .git: el commit llega por la variable GIT_SHA (--build-arg).
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');
const git = (cmd) => {
  try {
    return execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};

const commit = process.env.GIT_SHA || git('git rev-parse --short HEAD') || 'unknown';
// "dirty" = hay cambios sin commitear en el front al momento del build
const dirty = process.env.GIT_SHA ? false : git('git status --porcelain -- .') !== '';

const info = {
  version: pkg.version,
  commit: dirty ? `${commit}-dirty` : commit,
  buildDate: new Date().toISOString(),
};

fs.writeFileSync(
  path.join(root, 'src/environments/version.ts'),
  `// Archivo generado por scripts/gen-version.js. No editar.\nexport const VERSION = ${JSON.stringify(info, null, 2)};\n`
);
fs.writeFileSync(path.join(root, 'src/assets/version.json'), JSON.stringify(info, null, 2) + '\n');

console.log(`[gen-version] v${info.version} · ${info.commit} · ${info.buildDate}`);
