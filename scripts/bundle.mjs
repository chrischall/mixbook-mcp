// The fleet bundle (mcp-utils' fleetBundleOptions) plus one plugin, which the mcp-utils-bundle CLI cannot take.
// Same fix as musescore-mcp/scripts/bundle.mjs.
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { fleetBundleOptions } from '@chrischall/mcp-utils/bundle';

await build({
  ...fleetBundleOptions({ wsNoNative: true, zodAlias: false }),
  plugins: [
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
