import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import path from "path";

// The packages of the reputation systems import their descriptor files as text.
function descriptorRawPlugin() {
	return {
		name: 'descriptor-raw',
		enforce: 'pre' as const,
		load(id: string) {
			if (!id.endsWith('.descriptor')) return null;
			return `export default ${JSON.stringify(readFileSync(id, 'utf-8'))};`;
		},
	};
}

export default defineConfig({
	plugins: [descriptorRawPlugin(), sveltekit()],
  	resolve: {
    		alias: {
      			$lib: path.resolve("./src/lib"),
    		},
		dedupe: ['svelte', 'svelte/internal', 'svelte/store', 'svelte/transition', 'svelte/easing', 'svelte/animate', 'svelte/motion'],
  	},
	assetsInclude: ['**/*.es'],
	optimizeDeps: {
		exclude: ['sigma-reputation-system', 'source-application', 'forum-application', 'wallet-svelte-component'],
		include: ['sigmastate-js/main', 'sigmajs-crypto-facade', '@noble/hashes/blake2b', '@noble/hashes/sha256']
	},
	ssr: {
		noExternal: ['sigma-reputation-system', 'source-application', 'forum-application', 'wallet-svelte-component']
	}
});

