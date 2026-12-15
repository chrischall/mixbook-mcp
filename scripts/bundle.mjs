// The fleet bundle (mcp-utils' fleetBundleOptions) plus one plugin, which the mcp-utils-bundle CLI cannot take.
// Same fix as musescore-mcp/scripts/bundle.mjs.
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { fleetBundleOptions } from '@chrischall/mcp-utils/bundle';

const { metafile } = await build({
  ...fleetBundleOptions({ wsNoNative: true, zodAlias: false }),
  metafile: true,
  loader: { '.wasm': 'binary' },
  plugins: [
    {
      // The bundle runs without node_modules, so it carries the SVG renderer itself.
      name: 'resvg-inline-wasm',
      setup(b) {
        b.onLoad({ filter: /[\\/]src[\\/]wasm\.ts$/ }, () => ({
          contents: "import wasm from '@resvg/resvg-wasm/index_bg.wasm'; export const resvgWasm = () => wasm;",
          resolveDir: process.cwd(),
        }));
      },
    },
    {
      // fontkit needs unicode-properties, whose Node build reads data.trie from beside the module. In a bundle that
      // file is not there and the server dies at startup. The browser build carries the same data inline.
      name: 'unicode-properties-inline-trie',
      setup(b) {
        b.onResolve({ filter: /^#binary-trie$/ }, ({ importer }) => ({ path: join(dirname(importer), 'binaryTrie.browser.js') }));
      },
    },
  ],
});

// If src/wasm.ts moves, the swap above stops matching and the bundle would look for a file it does not have.
if (!Object.keys(metafile.inputs).some((f) => f.endsWith('.wasm'))) throw new Error('the bundle does not carry the SVG renderer');
