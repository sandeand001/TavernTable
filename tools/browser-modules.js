const fs = require('node:fs/promises');
const path = require('node:path');

const BROWSER_MODULE_PREFIX = '/vendor/npm/';
const packages = [
  {
    name: 'three',
    version: '0.170.0',
    allowed: /^(?:build\/three\.module\.js|examples\/jsm\/[a-zA-Z0-9_./-]+\.js)$/,
  },
  { name: 'cannon-es', version: '0.20.0', allowed: /^dist\/cannon-es\.js$/ },
];
const notFound = () => Object.assign(new Error('File not found'), { status: 404 });

function localBrowserImports(html) {
  for (const { name, version } of packages)
    html = html.replaceAll(
      `https://cdn.jsdelivr.net/npm/${name}@${version}/`,
      `${BROWSER_MODULE_PREFIX}${name}@${version}/`
    );
  return html;
}

async function resolveBrowserModule(root, pathname) {
  const definition = packages.find(({ name, version }) =>
    pathname.startsWith(`${BROWSER_MODULE_PREFIX}${name}@${version}/`)
  );
  if (!definition) throw notFound();
  const prefix = `${BROWSER_MODULE_PREFIX}${definition.name}@${definition.version}/`;
  const relative = pathname.slice(prefix.length);
  if (
    !definition.allowed.test(relative) ||
    relative.split('/').some((part) => !part || part.startsWith('.'))
  )
    throw notFound();
  const directory = await fs.realpath(path.join(root, 'node_modules', definition.name));
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
  if (manifest.name !== definition.name || manifest.version !== definition.version)
    throw Object.assign(
      new Error('The installed browser engine does not match the pinned import map'),
      { status: 500 }
    );
  const filename = await fs.realpath(path.join(directory, ...relative.split('/')));
  const actual = path.relative(directory, filename);
  if (actual.startsWith('..' + path.sep) || path.isAbsolute(actual)) throw notFound();
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw notFound();
  return { filename, size: stat.size, contentType: 'text/javascript; charset=utf-8' };
}

module.exports = { BROWSER_MODULE_PREFIX, localBrowserImports, resolveBrowserModule };
