#!/usr/bin/env node
// Starts a built service image, waits for deployment.health_path as the
// installation agent does, then calls the built bundle against it the way
// Core does (testConnection and every data source, with intera_service_url).
//
// deployment.settings get their default; a setting without one gets an
// obviously fake value (secrets and strings "smoke-test", numbers 0, booleans
// false), so a service that requires a setting still starts.
//
// Usage: node scripts/smoke-service.mjs <integration-dir> <local-image>
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const [dir, image] = process.argv.slice(2);
if (!dir || !image) {
  console.error('usage: smoke-service.mjs <integration-dir> <local-image>');
  process.exit(2);
}
const manifest = yaml.load(fs.readFileSync(path.join(dir, 'manifest.yaml'), 'utf8'), { schema: yaml.CORE_SCHEMA });
const deployment = manifest.deployment;
if (deployment?.type !== 'docker') {
  console.log('no docker deployment, nothing to smoke-test');
  process.exit(0);
}

const name = `smoke-${process.pid}`;
const FAKE = { string: 'smoke-test', secret: 'smoke-test', number: 0, boolean: false };
const URL_SETTING = /(?:^|_)(?:url|uri)$/i;
const firstOptionValue = (setting) => {
  const first = setting.options?.[0];
  return typeof first === 'string' ? first : first?.value ?? 'smoke-test';
};
const fakeSettingValue = (setting) => {
  if (setting.kind === 'enum') {
    return firstOptionValue(setting);
  }
  if (setting.kind === 'string' && URL_SETTING.test(setting.name ?? '')) {
    return 'https://smoke-test.example.com';
  }
  return FAKE[setting.kind];
};

const isSettingVisible = (setting, allSettings, resolvedValues, visited = new Set()) => {
  const condition = setting.visible_when;
  if (!condition) return true;
  if (visited.has(setting.name)) return false;
  const target = allSettings.find((s) => s.name === condition.setting);
  if (!target || target.kind === 'secret') return false;
  const nextVisited = new Set(visited);
  nextVisited.add(setting.name);
  if (!isSettingVisible(target, allSettings, resolvedValues, nextVisited)) return false;
  const effective = resolvedValues.has(target.name) ? resolvedValues.get(target.name) : target.default;
  return effective !== undefined && effective !== null && (condition.equals ?? []).includes(effective);
};

const serviceToken = crypto.randomBytes(32).toString('base64url');
const dataKey = deployment.data_path ? crypto.randomBytes(32).toString('base64') : null;
const platformSecrets = {
  INTERA_SERVICE_TOKEN: serviceToken,
  ...(dataKey !== null ? { INTERA_SERVICE_DATA_KEY: dataKey } : {}),
};

const declaredSettings = deployment.settings ?? [];
const defaultResolved = new Map();
for (const s of declaredSettings) {
  if (s.default !== undefined) defaultResolved.set(s.name, s.default);
}
const requiredWithoutDefault = declaredSettings.filter(
  (s) => s.required === true && s.default === undefined && isSettingVisible(s, declaredSettings, defaultResolved),
);
if (requiredWithoutDefault.length > 0) {
  const missingName = `${name}-missing`;
  const fixedEnv = Object.entries({ ...(deployment.env ?? {}), ...platformSecrets }).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  try {
    execFileSync('docker', ['run', '-d', '--name', missingName, ...fixedEnv, image], { stdio: 'ignore' });
    const waitDeadline = Date.now() + 15_000;
    let exited = false;
    let exitCode = 0;
    while (Date.now() < waitDeadline) {
      const inspect = execFileSync('docker', ['inspect', '--format', '{{.State.Running}}:{{.State.ExitCode}}', missingName], { encoding: 'utf8' }).trim();
      const [running, code] = inspect.split(':');
      if (running === 'false') {
        exited = true;
        exitCode = Number(code);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    if (!exited || exitCode === 0) {
      throw new Error('service stayed up or exited 0 when required deployment.settings were omitted');
    }
    console.log('verified: fails fast at startup when required settings are missing');
  } finally {
    spawnSync('docker', ['rm', '-f', missingName], { stdio: 'ignore' });
  }
}

const variables = { ...(deployment.env ?? {}), ...platformSecrets };
const smokeResolved = new Map();
for (const setting of declaredSettings) {
  if (setting.default !== undefined) {
    smokeResolved.set(setting.name, setting.default);
  } else if (setting.required === true) {
    smokeResolved.set(setting.name, fakeSettingValue(setting));
  }
}
for (const setting of declaredSettings) {
  if (!isSettingVisible(setting, declaredSettings, smokeResolved)) continue;
  if (!smokeResolved.has(setting.name)) continue;
  const value = smokeResolved.get(setting.name);
  variables[setting.env ?? setting.name.toUpperCase()] = String(value);
}
const env = Object.entries(variables).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
execFileSync('docker', ['run', '-d', '--name', name, '-p', `127.0.0.1::${deployment.port}`, ...env, image], { stdio: 'inherit' });
const cleanup = () => spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });

try {
  const mapping = execFileSync('docker', ['port', name, `${deployment.port}/tcp`], { encoding: 'utf8' }).trim().split('\n')[0];
  const baseUrl = `http://127.0.0.1:${mapping.split(':').pop()}`;
  const healthPath = deployment.health_path ?? '/';
  const deadline = Date.now() + 60_000;
  let healthy = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}${healthPath}`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) {
        healthy = true;
        break;
      }
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!healthy) {
    spawnSync('docker', ['logs', '--tail', '50', name], { stdio: 'inherit' });
    throw new Error(`GET ${healthPath} did not answer 2xx within 60 s`);
  }
  console.log(`healthy: GET ${healthPath}`);
  const user = execFileSync('docker', ['image', 'inspect', '--format', '{{.Config.User}}', image], { encoding: 'utf8' }).trim();
  if (user === '' || /^(root|0)(:|$)/.test(user)) throw new Error('the image runs as root; set a non-root USER');
  console.log(`runs as user ${user}`);

  const bundleEntry = path.resolve(dir, 'bundle', 'dist', 'index.js');
  const loaded = require(bundleEntry);
  const bundle = loaded.default && loaded.default.manifest ? loaded.default : loaded;
  if (!bundle?.manifest || typeof bundle.manifest.id !== 'string') {
    throw new Error('bundle/dist/index.js did not export a valid manifest');
  }
  console.log(`loaded bundle: ${bundle.manifest.id}@${bundle.manifest.version}`);

  const needsExternalServiceSecrets = (deployment.settings ?? []).some(
    (s) => s.kind === 'secret' || (s.required === true && s.default === undefined),
  );
  const needsConnectionSecrets = (bundle.manifest.configSchema ?? []).some(
    (f) => f.required === true && f.defaultValue === undefined && f.default === undefined,
  );
  if (needsExternalServiceSecrets || needsConnectionSecrets) {
    console.log('skipping live getData smoke calls: integration requires upstream credentials');
  } else {
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'try-bundle.mjs'), dir, `--service-url=${baseUrl}`, `--service-token=${serviceToken}`],
      { stdio: 'inherit' },
    );
    if (result.status !== 0) throw new Error('the bundle failed against the running service');
  }
} catch (error) {
  console.error(`::error title=${dir}::${error.message}`);
  process.exitCode = 1;
} finally {
  cleanup();
}
