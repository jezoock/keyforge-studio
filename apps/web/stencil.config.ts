import type { Config } from '@stencil/core';
import { sass } from '@stencil/sass';

export const config: Config = {
  namespace: 'keyforge',
  globalStyle: 'src/global/app.scss',
  globalScript: 'src/global/app.ts',
  plugins: [sass()],
  devServer: {
    port: 3333,
    openBrowser: false,
  },
  outputTargets: [
    {
      type: 'www',
      dir: 'www',
      serviceWorker: null,
      copy: [
        {
          src: '../node_modules/dot-stash/dist/css/default.css',
          dest: 'assets/css/dot-stash.css',
        },
        {
          src: '../node_modules/dot-stash/dist/css/LICENSE-icons.txt',
          dest: 'assets/css/LICENSE-icons.txt',
        },
        {
          src: '../../../packages/case-engine/node_modules/replicad-opencascadejs/dist/replicad_single.wasm',
          dest: 'assets/wasm/replicad_single.wasm',
        },
        {
          src: '../../../packages/case-engine/node_modules/replicad-opencascadejs/dist/replicad_single.js',
          dest: 'assets/wasm/replicad_single.js',
        },
        {
          src: 'assets/pricing-snapshot.json',
          dest: 'assets/pricing-snapshot.json',
        },
      ],
    },
  ],
};
