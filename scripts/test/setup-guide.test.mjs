// Unit tests for setup.md loading, include expansion, validation, and bundle build injection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildBundle } from '../build-bundle.mjs';
import {
  expandSetupGuideIncludes,
  loadSetupGuide,
  SETUP_GUIDE_MAX_LENGTH,
  validateSetupGuideValue,
} from '../setup-guide.mjs';

const require = createRequire(import.meta.url);

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intera-setup-guide-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

function writeFiles(root, files) {
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(root, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
}

test('returns null when an integration has no setup.md', async () => {
  await withTempDir((dir) => {
    assert.equal(loadSetupGuide(dir), null);
  });
});

test('loads English-only setup.md as a plain string', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, {
      'setup.md': '1. Create an API token.\r\n2. Paste it below.\r\n\r\n',
    });
    const loaded = loadSetupGuide(dir);
    assert.equal(loaded.value, '1. Create an API token.\n2. Paste it below.');
    assert.equal(loaded.files.length, 1);
  });
});

test('loads setup.md and setup.ru.md as a bilingual object', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, {
      'setup.md': '1. Open settings.\n',
      'setup.ru.md': '1. Откройте настройки.\n',
    });
    const loaded = loadSetupGuide(dir);
    assert.deepEqual(loaded.value, {
      en: '1. Open settings.',
      ru: '1. Откройте настройки.',
    });
    assert.equal(loaded.files.length, 2);
  });
});

test('rejects setup.ru.md without setup.md', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, { 'setup.ru.md': '1. Откройте настройки.\n' });
    assert.throws(() => loadSetupGuide(dir), /cannot be used without setup\.md/);
  });
});

test('expands include directives with list indentation and infers language from extension', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, {
      'slack-app-manifest.yaml': 'display_information:\n  name: INTERA\n\nscopes:\n  - chat:write\n\n',
      'setup.md': [
        '1. Open Slack apps.',
        '2. Paste this manifest:',
        '',
        '   <!-- include: slack-app-manifest.yaml -->',
        '',
        '3. Install the app.',
      ].join('\n'),
    });
    const loaded = loadSetupGuide(dir);
    assert.equal(
      loaded.value,
      [
        '1. Open Slack apps.',
        '2. Paste this manifest:',
        '',
        '   ```yaml',
        '   display_information:',
        '     name: INTERA',
        '',
        '   scopes:',
        '     - chat:write',
        '   ```',
        '',
        '3. Install the app.',
      ].join('\n'),
    );
  });
});

test('supports explicit lang override and avoids colliding with backticks inside included files', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, {
      'snippet.txt': 'before\n```\ninside\n```\nafter\n',
      'setup.md': '<!-- include: snippet.txt lang=markdown -->\n',
    });
    const loaded = loadSetupGuide(dir);
    assert.equal(
      loaded.value,
      '````markdown\nbefore\n```\ninside\n```\nafter\n````',
    );
  });
});

test('does not expand include directives inside existing fenced code blocks', async () => {
  await withTempDir((dir) => {
    const markdown = ['```markdown', '<!-- include: does-not-exist.yaml -->', '```'].join('\n');
    assert.equal(expandSetupGuideIncludes(markdown, dir), markdown);
  });
});

test('rejects missing includes, path traversal, absolute paths, and malformed directives', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, { 'setup.md': '<!-- include: missing.yaml -->\n' });
    assert.throws(() => loadSetupGuide(dir), /does not exist/);

    writeFiles(dir, { 'setup.md': '<!-- include: ../secret.yaml -->\n' });
    assert.throws(() => loadSetupGuide(dir), /escapes the integration folder/);

    writeFiles(dir, { 'setup.md': '<!-- include: /etc/passwd -->\n' });
    assert.throws(() => loadSetupGuide(dir), /must be relative/);

    writeFiles(dir, { 'setup.md': '<!-- include: unclosed.yaml\n' });
    assert.throws(() => loadSetupGuide(dir), /malformed include directive/);
  });
});

test('enforces non-empty guides and the 20 000 character limit', async () => {
  await withTempDir((dir) => {
    writeFiles(dir, { 'setup.md': '   \n\n  ' });
    assert.throws(() => loadSetupGuide(dir), /must not be empty/);

    writeFiles(dir, { 'setup.md': 'a'.repeat(SETUP_GUIDE_MAX_LENGTH + 1) });
    assert.throws(() => loadSetupGuide(dir), /exceeds 20000 characters/);
  });

  const problems = [];
  const fail = (field, message) => problems.push(`${field}: ${message}`);
  assert.equal(validateSetupGuideValue('1. Step one.', 'setup_guide', fail), true);
  assert.equal(validateSetupGuideValue({ en: '1. Step.', ru: '1. Шаг.' }, 'setup_guide', fail), true);
  assert.deepEqual(problems, []);

  assert.equal(validateSetupGuideValue({ en: 'ok', de: 'nein' }, 'setup_guide', fail), false);
  assert.match(problems[0], /^setup_guide\.de: unknown locale/);
});

test('buildBundle inlines setup.md into both ESM and CJS bundle exports and harness builds', async () => {
  await withTempDir(async (dir) => {
    writeFiles(dir, {
      'config.yaml': 'name: Demo\n',
      'setup.md': '1. Paste:\n\n   <!-- include: config.yaml -->\n',
      'setup.ru.md': '1. Вставьте:\n\n   <!-- include: config.yaml -->\n',
      'bundle/tsconfig.json': JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'commonjs',
          strict: true,
          noEmit: true,
        },
        include: ['src/**/*.ts', 'test/**/*.ts'],
      }),
      'bundle/src/manifest.ts':
        'export const manifest: { id: string; setup_guide?: unknown } = { id: "demo" };\n',
      'bundle/src/index.ts':
        'declare const module: { exports: unknown };\nimport { manifest } from "./manifest";\nmodule.exports = { manifest };\n',
      'bundle/test/harness.ts':
        'export { manifest } from "../src/manifest";\n',
      'bundle/assets/icon.svg': '<svg/>\n',
    });

    const bundleDir = path.join(dir, 'bundle');
    await buildBundle({ bundleDir });
    await buildBundle({
      bundleDir,
      entry: 'test/harness.ts',
      outfile: 'test/dist/harness.cjs',
    });

    const distPath = path.join(bundleDir, 'dist', 'index.js');
    const harnessPath = path.join(bundleDir, 'test', 'dist', 'harness.cjs');
    delete require.cache[distPath];
    delete require.cache[harnessPath];
    const distMod = require(distPath);
    const harnessMod = require(harnessPath);

    assert.deepEqual(distMod.manifest.setup_guide, {
      en: '1. Paste:\n\n   ```yaml\n   name: Demo\n   ```',
      ru: '1. Вставьте:\n\n   ```yaml\n   name: Demo\n   ```',
    });
    assert.deepEqual(harnessMod.manifest, distMod.manifest);
    assert.equal(fs.existsSync(path.join(bundleDir, 'dist', 'assets', 'icon.svg')), true);
  });
});

test('buildBundle rejects defining setup_guide in both setup.md and src/manifest.ts', async () => {
  await withTempDir(async (dir) => {
    writeFiles(dir, {
      'setup.md': '1. From markdown.\n',
      'bundle/tsconfig.json': JSON.stringify({
        compilerOptions: { target: 'ES2022', module: 'commonjs', strict: true, noEmit: true },
        include: ['src/**/*.ts'],
      }),
      'bundle/src/manifest.ts':
        'export const manifest = { id: "demo", setup_guide: "1. Hardcoded." };\n',
      'bundle/src/index.ts':
        'export { manifest } from "./manifest";\n',
    });

    await assert.rejects(
      buildBundle({ bundleDir: path.join(dir, 'bundle') }),
      /setup_guide is set in TypeScript while setup\.md also exists/,
    );
  });
});
