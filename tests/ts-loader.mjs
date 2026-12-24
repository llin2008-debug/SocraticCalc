import { existsSync, readFileSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function tryResolveFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    `${basePath}.mjs`,
    `${basePath}.js`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
    path.join(basePath, 'index.js')
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore stat errors
      }
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file://')
    ) {
      const isRaw = specifier.endsWith('?raw');
      const cleanSpecifier = isRaw ? specifier.slice(0, -4) : specifier;
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, cleanSpecifier);
      const resolved = tryResolveFile(candidate);
      if (resolved) {
        return {
          shortCircuit: true,
          url: `${pathToFileURL(resolved).href}${isRaw ? '?raw' : ''}`
        };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('?raw') && url.startsWith('file://')) {
      const filePath = fileURLToPath(url.slice(0, -4));
      const content = readFileSync(filePath, 'utf8');
      return {
        shortCircuit: true,
        format: 'module',
        source: `export default ${JSON.stringify(content)};`
      };
    }
    return nextLoad(url, context);
  }
});
