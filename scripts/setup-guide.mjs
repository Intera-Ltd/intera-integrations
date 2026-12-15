// Loads and validates integration setup guides from setup.md (and optional
// setup.ru.md) in an integration folder, expanding explicit file includes into
// fenced code blocks for INTERA Core's Markdown renderer.
import fs from 'node:fs';
import path from 'node:path';

export const SETUP_GUIDE_FILE = 'setup.md';
export const SETUP_GUIDE_TRANSLATION_FILES = Object.freeze({
  ru: 'setup.ru.md',
});
/** Must stay aligned with INTEGRATION_SETUP_GUIDE_MAX_LENGTH in intera-core. */
export const SETUP_GUIDE_MAX_LENGTH = 20_000;

const TEXT_LOCALES = ['en', ...Object.keys(SETUP_GUIDE_TRANSLATION_FILES)];
const FENCE_OPEN_PATTERN = /^(`{3,})\s*([^`\s]*)\s*$/;
const FENCE_CLOSE_PATTERN = /^`{3,}$/;
const INCLUDE_DIRECTIVE_PATTERN =
  /^([ \t]*)<!--\s*include:\s*([^\s>]+)(?:\s+lang=([A-Za-z0-9_+-]+))?\s*-->[ \t]*$/i;
const INCLUDE_HINT_PATTERN = /<!--\s*include:/i;

const EXTENSION_LANGUAGES = new Map([
  ['.yaml', 'yaml'],
  ['.yml', 'yaml'],
  ['.json', 'json'],
  ['.http', 'http'],
  ['.sh', 'bash'],
  ['.bash', 'bash'],
  ['.ps1', 'powershell'],
  ['.ts', 'ts'],
  ['.js', 'js'],
  ['.mjs', 'js'],
  ['.cjs', 'js'],
  ['.xml', 'xml'],
  ['.sql', 'sql'],
  ['.ini', 'ini'],
  ['.toml', 'toml'],
]);

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Loads `setup.md` (and optional localized files such as `setup.ru.md`) from
 * `integrationDir`. Returns `null` when no setup guide files exist.
 */
export function loadSetupGuide(integrationDir) {
  const rootDir = path.resolve(integrationDir);
  const enPath = path.join(rootDir, SETUP_GUIDE_FILE);
  const hasEn = fs.existsSync(enPath);

  const translationEntries = Object.entries(SETUP_GUIDE_TRANSLATION_FILES)
    .map(([locale, fileName]) => ({
      locale,
      fileName,
      filePath: path.join(rootDir, fileName),
    }))
    .filter((entry) => fs.existsSync(entry.filePath));

  if (!hasEn && translationEntries.length === 0) {
    return null;
  }
  if (!hasEn) {
    const names = translationEntries.map((entry) => entry.fileName).join(', ');
    throw new Error(
      `${names} cannot be used without ${SETUP_GUIDE_FILE} (English is the primary setup guide)`,
    );
  }

  const files = [enPath];
  const en = readAndExpandGuideFile(enPath, rootDir, SETUP_GUIDE_FILE, files);
  assertGuideLength(en, SETUP_GUIDE_FILE);

  if (translationEntries.length === 0) {
    return { value: en, files };
  }

  const value = { en };
  for (const entry of translationEntries) {
    files.push(entry.filePath);
    const localized = readAndExpandGuideFile(
      entry.filePath,
      rootDir,
      entry.fileName,
      files,
    );
    assertGuideLength(localized, entry.fileName);
    value[entry.locale] = localized;
  }
  return { value, files };
}

/**
 * Expands `<!-- include: relative/file [lang=...] -->` directives outside
 * fenced code blocks into fenced blocks preserving the directive's indentation.
 */
export function expandSetupGuideIncludes(
  markdown,
  integrationDir,
  sourceLabel = SETUP_GUIDE_FILE,
  includedFiles = [],
) {
  const rootDir = path.resolve(integrationDir);
  const realRoot = fs.realpathSync(rootDir);
  const lines = normalizeLineEndings(markdown).split('\n');
  const output = [];
  let activeFence = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    if (activeFence !== null) {
      output.push(line);
      if (FENCE_CLOSE_PATTERN.test(trimmed) && trimmed.length >= activeFence) {
        activeFence = null;
      }
      continue;
    }

    const fenceOpen = FENCE_OPEN_PATTERN.exec(trimmed);
    if (fenceOpen) {
      activeFence = fenceOpen[1].length;
      output.push(line);
      continue;
    }

    const includeMatch = INCLUDE_DIRECTIVE_PATTERN.exec(line);
    if (includeMatch) {
      const [, indent, rawTarget, explicitLang] = includeMatch;
      const resolved = resolveIncludedFile(
        rootDir,
        realRoot,
        rawTarget,
        sourceLabel,
        index + 1,
      );
      includedFiles.push(resolved);
      const includedText = normalizeLineEndings(
        fs.readFileSync(resolved, 'utf8'),
      ).replace(/\n+$/, '');
      const language =
        explicitLang !== undefined
          ? explicitLang.toLowerCase()
          : inferCodeLanguage(resolved);
      output.push(formatFencedBlock(includedText, indent, language));
      continue;
    }

    if (INCLUDE_HINT_PATTERN.test(line)) {
      throw new Error(
        `${sourceLabel}:${index + 1}: malformed include directive; expected <!-- include: relative/path [lang=yaml] -->`,
      );
    }

    output.push(line);
  }

  return output.join('\n').trim();
}

/**
 * Validates a runtime `manifest.setup_guide` value against the Core contract
 * (`string` or `{ en, ru? }`, non-empty, <= 20 000 characters per language).
 */
export function validateSetupGuideValue(value, field, fail) {
  if (typeof value === 'string') {
    if (value.trim() === '') {
      fail(field, 'must not be empty');
      return false;
    }
    if (value.length > SETUP_GUIDE_MAX_LENGTH) {
      fail(
        field,
        `must be at most ${SETUP_GUIDE_MAX_LENGTH} characters (got ${value.length})`,
      );
      return false;
    }
    return true;
  }

  if (!isRecord(value)) {
    fail(field, 'must be a non-empty string or an object { en, ru? }');
    return false;
  }

  let ok = true;
  for (const key of Object.keys(value)) {
    if (!TEXT_LOCALES.includes(key)) {
      fail(`${field}.${key}`, `unknown locale (allowed: ${TEXT_LOCALES.join(', ')})`);
      ok = false;
    }
  }

  if (typeof value.en !== 'string' || value.en.trim() === '') {
    fail(`${field}.en`, 'must be a non-empty string');
    ok = false;
  } else if (value.en.length > SETUP_GUIDE_MAX_LENGTH) {
    fail(
      `${field}.en`,
      `must be at most ${SETUP_GUIDE_MAX_LENGTH} characters (got ${value.en.length})`,
    );
    ok = false;
  }

  for (const locale of Object.keys(SETUP_GUIDE_TRANSLATION_FILES)) {
    const localized = value[locale];
    if (localized === undefined) continue;
    if (typeof localized !== 'string' || localized.trim() === '') {
      fail(`${field}.${locale}`, 'must be a non-empty string');
      ok = false;
    } else if (localized.length > SETUP_GUIDE_MAX_LENGTH) {
      fail(
        `${field}.${locale}`,
        `must be at most ${SETUP_GUIDE_MAX_LENGTH} characters (got ${localized.length})`,
      );
      ok = false;
    }
  }

  return ok;
}

function readAndExpandGuideFile(filePath, rootDir, sourceLabel, files) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const included = [];
  const expanded = expandSetupGuideIncludes(raw, rootDir, sourceLabel, included);
  for (const dep of included) {
    if (!files.includes(dep)) files.push(dep);
  }
  return expanded;
}

function assertGuideLength(text, sourceLabel) {
  if (text.trim() === '') {
    throw new Error(`${sourceLabel}: setup guide must not be empty`);
  }
  if (text.length > SETUP_GUIDE_MAX_LENGTH) {
    throw new Error(
      `${sourceLabel}: setup guide exceeds ${SETUP_GUIDE_MAX_LENGTH} characters (${text.length})`,
    );
  }
}

function resolveIncludedFile(rootDir, realRoot, rawTarget, sourceLabel, lineNumber) {
  if (
    rawTarget.startsWith('/') ||
    rawTarget.startsWith('\\') ||
    path.isAbsolute(rawTarget)
  ) {
    throw new Error(
      `${sourceLabel}:${lineNumber}: include path "${rawTarget}" must be relative to the integration folder`,
    );
  }
  const candidate = path.resolve(rootDir, rawTarget);
  const rel = path.relative(rootDir, candidate);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(
      `${sourceLabel}:${lineNumber}: include path "${rawTarget}" escapes the integration folder`,
    );
  }
  if (!fs.existsSync(candidate)) {
    throw new Error(
      `${sourceLabel}:${lineNumber}: included file "${rawTarget}" does not exist`,
    );
  }
  const stat = fs.statSync(candidate);
  if (!stat.isFile()) {
    throw new Error(
      `${sourceLabel}:${lineNumber}: included path "${rawTarget}" is not a regular file`,
    );
  }
  const realCandidate = fs.realpathSync(candidate);
  const realRel = path.relative(realRoot, realCandidate);
  if (realRel === '' || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new Error(
      `${sourceLabel}:${lineNumber}: included file "${rawTarget}" resolves outside the integration folder`,
    );
  }
  return candidate;
}

function inferCodeLanguage(filePath) {
  return EXTENSION_LANGUAGES.get(path.extname(filePath).toLowerCase()) ?? '';
}

function formatFencedBlock(content, indent, language) {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(content) + 1));
  const bodyLines = content
    .split('\n')
    .map((line) => (line.length > 0 ? `${indent}${line}` : ''));
  return [`${indent}${fence}${language}`, ...bodyLines, `${indent}${fence}`].join('\n');
}

function longestBacktickRun(text) {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) {
    if (match[0].length > longest) longest = match[0].length;
  }
  return longest;
}

function normalizeLineEndings(text) {
  return text.replace(/\r\n?/g, '\n');
}
