#!/usr/bin/env node
// Shared bundle builder for integrations in this repository.
//
// Default mode (run from `<integration>/bundle`):
//   1. Cleans `dist/`
//   2. Type-checks with `tsc -p tsconfig.json --noEmit`
//   3. Bundles `src/index.ts` -> `dist/index.js` via esbuild, automatically
//      inlining `../setup.md` (and optional `../setup.ru.md`) into
//      `manifest.setup_guide` when present
//   4. Copies `assets/` -> `dist/assets/` when `assets/` exists
//
// Custom entry mode (for unit-test harnesses):
//   node ../../../../scripts/build-bundle.mjs --entry test/harness.ts --outfile test/dist/harness.cjs
//   Skips cleaning `dist/`, `tsc`, and asset copying while still injecting
//   `setup_guide` into `src/manifest.ts` so harness tests see the same manifest.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSetupGuide, SETUP_GUIDE_FILE } from './setup-guide.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_EXPORT_PATTERN = /\bexport\s+(?:const|let|var)\s+manifest\b/;
const HARDCODED_SETUP_GUIDE_PATTERN = /\bsetup_guide\s*:/;

export async function buildBundle(options = {}) {
  const bundleDir = path.resolve(options.bundleDir ?? process.cwd());
  const integrationDir = path.resolve(
    options.integrationDir ?? path.dirname(bundleDir),
  );
  const customEntry = options.entry !== undefined || options.outfile !== undefined;
  const entry = options.entry ?? 'src/index.ts';
  const outfile = options.outfile ?? 'dist/index.js';
  const skipTypecheck = options.skipTypecheck ?? customEntry;
  const skipClean = options.skipClean ?? customEntry;
  const skipAssets = options.skipAssets ?? customEntry;

  const entryPath = path.resolve(bundleDir, entry);
  const outfilePath = path.resolve(bundleDir, outfile);
  const manifestPath = path.resolve(bundleDir, 'src', 'manifest.ts');

  if (!skipClean) {
    fs.rmSync(path.join(bundleDir, 'dist'), { recursive: true, force: true });
  }

  if (!skipTypecheck) {
    runTypecheck(bundleDir);
  }

  const setupGuide = loadSetupGuide(integrationDir);
  const plugins = [];
  if (setupGuide !== null) {
    if (!fs.existsSync(manifestPath)) {
      throw new Error(
        `${SETUP_GUIDE_FILE} found in ${integrationDir}, but ${manifestPath} does not exist`,
      );
    }
    plugins.push(createSetupGuidePlugin(manifestPath, setupGuide.value));
  }

  const esbuild = loadPackage(bundleDir, 'esbuild');
  await esbuild.build({
    absWorkingDir: bundleDir,
    entryPoints: [entryPath],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: outfilePath,
    plugins,
  });

  if (!skipAssets) {
    const assetsDir = path.join(bundleDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      fs.cpSync(assetsDir, path.join(bundleDir, 'dist', 'assets'), {
        recursive: true,
      });
    }
  }

  return { outfile: outfilePath, hasSetupGuide: setupGuide !== null };
}

export function createSetupGuidePlugin(manifestPath, setupGuideValue) {
  const targetKey = normalizePathKey(manifestPath);
  const serialized = JSON.stringify(setupGuideValue);

  return {
    name: 'intera-setup-guide',
    setup(build) {
      build.onLoad({ filter: /[/\\]manifest\.ts$/ }, (args) => {
        if (normalizePathKey(args.path) !== targetKey) {
          return null;
        }
        const source = fs.readFileSync(args.path, 'utf8');
        const codeOnly = stripCommentsAndStrings(source);
        if (HARDCODED_SETUP_GUIDE_PATTERN.test(codeOnly)) {
          return {
            errors: [
              {
                text: `manifest.setup_guide is set in TypeScript while ${SETUP_GUIDE_FILE} also exists; keep setup instructions in ${SETUP_GUIDE_FILE} only`,
              },
            ],
          };
        }
        if (!MANIFEST_EXPORT_PATTERN.test(codeOnly)) {
          return {
            errors: [
              {
                text: `expected an exported \`manifest\` binding to attach setup_guide from ${SETUP_GUIDE_FILE}`,
              },
            ],
          };
        }
        const injected = `${source}\nObject.assign(manifest, { setup_guide: ${serialized} });\n`;
        return {
          contents: injected,
          loader: 'ts',
          resolveDir: path.dirname(args.path),
        };
      });
    },
  };
}

function runTypecheck(bundleDir) {
  const tscBin = resolvePackagePath(bundleDir, 'typescript/bin/tsc');
  execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.json', '--noEmit'], {
    cwd: bundleDir,
    stdio: 'inherit',
  });
}

function loadPackage(bundleDir, specifier) {
  const resolved = resolvePackagePath(bundleDir, specifier);
  const req = createRequire(import.meta.url);
  return req(resolved);
}

function resolvePackagePath(bundleDir, specifier) {
  const roots = [
    path.join(bundleDir, 'package.json'),
    path.join(REPO_ROOT, 'package.json'),
  ];
  for (const pkgJson of roots) {
    if (!fs.existsSync(pkgJson)) continue;
    try {
      return createRequire(pkgJson).resolve(specifier);
    } catch {
      // Fall back to the next search root.
    }
  }
  throw new Error(
    `Could not resolve "${specifier}" from ${bundleDir} or ${REPO_ROOT}`,
  );
}

function normalizePathKey(filePath) {
  let resolved = path.resolve(filePath);
  try {
    resolved = fs.realpathSync(resolved);
  } catch {
    // Keep path.resolve() when the file does not exist yet.
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Strips comments and string literals so lightweight token checks ignore text. */
function stripCommentsAndStrings(source) {
  return source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    ' ',
  );
}

function parseCliArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--entry' && argv[i + 1]) {
      options.entry = argv[++i];
    } else if (arg === '--outfile' && argv[i + 1]) {
      options.outfile = argv[++i];
    } else if (arg === '--bundle-dir' && argv[i + 1]) {
      options.bundleDir = argv[++i];
    } else if (arg === '--integration-dir' && argv[i + 1]) {
      options.integrationDir = argv[++i];
    } else if (arg === '--skip-typecheck') {
      options.skipTypecheck = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if ((options.entry && !options.outfile) || (!options.entry && options.outfile)) {
    throw new Error('--entry and --outfile must be provided together');
  }
  return options;
}

if (
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) ===
    fs.realpathSync(fileURLToPath(import.meta.url))
) {
  buildBundle(parseCliArgs(process.argv.slice(2))).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
