// Puts the laptop version together in build/laptop. Use release.sh, which also packs it.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const here = import.meta.dirname;
const repo = path.dirname(here);
const out = path.join(repo, 'build/laptop');
const server = path.join(out, 'app/server');

fs.rmSync(path.join(out, 'app'), { recursive: true, force: true });
fs.cpSync(path.join(here, 'app'), path.join(out, 'app'), { recursive: true });
fs.copyFileSync(path.join(repo, 'firebase-applet-config.json'), path.join(out, 'firebase-applet-config.json'));

await build({
  entryPoints: [path.join(repo, 'server.ts')],
  outfile: path.join(server, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['vite', '@electric-sql/pglite'],
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
  plugins: [
    {
      name: 'laptop',
      setup(b) {
        b.onLoad({ filter: /src[\\/]db[\\/]index\.ts$/ }, () => ({
          contents: fs.readFileSync(path.join(here, 'db.ts'), 'utf8'),
          loader: 'ts',
          resolveDir: here,
        }));
        // Only this computer may open the app, not others on the same network
        b.onLoad({ filter: /[\\/]server\.ts$/ }, (args) => {
          if (args.path !== path.join(repo, 'server.ts')) return;
          const source = fs.readFileSync(args.path, 'utf8');
          const contents = source.replace("app.listen(PORT, '0.0.0.0'", "app.listen(PORT, '127.0.0.1'");
          if (contents === source) throw new Error('app.listen was not found in server.ts');
          return { contents, loader: 'ts' };
        });
      },
    },
  ],
});

fs.cpSync(path.join(repo, 'dist'), path.join(server, 'dist'), { recursive: true });
// PGlite loads its own files at run time, so it can't be part of the bundle. Its types, source maps and extensions aren't needed.
const pglite = path.resolve(path.dirname(createRequire(import.meta.url).resolve('@electric-sql/pglite')), '..');
fs.cpSync(pglite, path.join(server, 'node_modules/@electric-sql/pglite'), {
  recursive: true,
  dereference: true,
  filter: (file) => !/\.(map|d\.c?ts|tar\.gz)$/.test(file),
});
