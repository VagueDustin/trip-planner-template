#!/usr/bin/env node
// Bundle the server (with the Claude SDK and the trip data it reads) into dist-server/, so the
// Docker image (or any host) runs it with plain node and no node_modules.
//   node scripts/build-server.mjs
//   ROOT=dist DATA=.data node dist-server/server.mjs
import { build } from 'vite'
import { TRIP_DIR } from '../trip-dir.mjs'

// Two builds, because server.mjs only starts listening when it is the file node was started with
// (it compares its own import.meta.url). A shared chunk would break that check, so users.mjs keeps
// importing ./server.mjs as a separate file, exactly as it does unbundled.
const bundle = (entry, emptyOutDir, external = []) => build({
  configFile: false,
  resolve: { alias: { '@trip': TRIP_DIR } },
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: entry,
    target: 'node26',
    outDir: 'dist-server',
    emptyOutDir,
    minify: false, // readable stack traces in the server log
    rolldownOptions: { external, output: { format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' } },
  },
})

await bundle('server/server.mjs', true)
await bundle('server/users.mjs', false, ['./server.mjs'])
