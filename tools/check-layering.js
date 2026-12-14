/* eslint-env node */
// Lower layers cannot depend on UI. TerrainEngine also remains renderer-independent.
// Exit codes: 0 = clean, 1 = violations, 2 = unavailable/invalid source.
/* eslint-disable no-console */
const path = require('path');
const fs = require('fs');
const fg = require('fast-glob');
const acorn = require('acorn');

const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveImport(fromFile, rawSource, srcDir) {
  const base = rawSource.startsWith('@/')
    ? path.resolve(srcDir, rawSource.slice(2))
    : rawSource.startsWith('.')
      ? path.resolve(path.dirname(fromFile), rawSource)
      : null;
  if (!base) return null;
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  if (fs.existsSync(base + '.js')) return base + '.js';
  if (fs.existsSync(path.join(base, 'index.js'))) return path.join(base, 'index.js');
  return base;
}

function* nodes(value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.type === 'string') yield value;
  for (const child of Object.values(value)) {
    if (Array.isArray(child)) {
      for (const item of child) yield* nodes(item);
    } else if (child && typeof child === 'object') yield* nodes(child);
  }
}

function importSource(node) {
  if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type))
    return node.source?.value;
  if (node.type === 'ImportExpression') return node.source.value;
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'require' &&
    node.arguments[0]?.type === 'Literal'
  )
    return node.arguments[0].value;
  return null;
}

function collectViolations({ root = PROJECT_ROOT } = {}) {
  const srcDir = path.join(root, 'src');
  const uiDir = path.join(srcDir, 'ui');
  const terrainOwner = path.join(srcDir, 'terrain', 'TerrainEngine.js');
  const patterns = ['src/**/*.js', '!src/ui/**'];
  const files = fg.sync(patterns, { cwd: root, absolute: true });
  const violations = [];

  for (const matched of files) {
    const file = path.resolve(matched);
    const code = fs.readFileSync(file, 'utf8');
    const ast = acorn.parse(code, { sourceType: 'module', ecmaVersion: 'latest' });
    for (const node of nodes(ast)) {
      const source = importSource(node);
      if (typeof source !== 'string') continue;
      const resolved = resolveImport(file, source, srcDir);
      const ui = resolved && (resolved === uiDir || resolved.startsWith(uiDir + path.sep));
      const renderer =
        file === terrainOwner &&
        (/^(?:three|pixi(?:\.js)?)(?:\/|$)/i.test(source) ||
          (resolved && path.basename(resolved) === 'PixiStub.js'));
      if (!ui && !renderer) continue;
      violations.push({
        file: path.relative(root, file),
        importSource: source,
        resolved: resolved ? path.relative(root, resolved) : source,
        rule: ui ? 'lower-layer-ui' : 'terrain-owner-renderer',
      });
    }
  }
  return violations;
}

function main() {
  try {
    const violations = collectViolations();
    const asJson = process.argv.includes('--json');
    if (violations.length === 0) {
      if (asJson) {
        console.log(JSON.stringify({ ok: true, violations: [] }, null, 2));
      } else {
        console.log('Layering check passed (UI direction and terrain-owner independence).');
      }
      return 0;
    }
    if (asJson) {
      console.log(JSON.stringify({ ok: false, violations }, null, 2));
    } else {
      console.error('\nLayering violations detected:');
      for (const v of violations) {
        console.error(`  ${v.file} -> ${v.importSource} (resolves to ${v.resolved})`);
      }
      console.error(`\nTotal: ${violations.length} violation(s).`);
      console.error(
        '\nFix: use domain helpers or inject UI ports without coupling the terrain owner to a renderer.'
      );
    }
    return 1;
  } catch (e) {
    console.error('Layering check internal error:', e);
    return 2;
  }
}

module.exports = { collectViolations };

if (require.main === module) process.exitCode = main();
