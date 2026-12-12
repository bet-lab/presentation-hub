import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit({ files: { hooks: { client: 'src/client-hooks' }, serviceWorker: 'src/worker' } })]
});
