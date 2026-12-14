import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit({ alias: { '$hub-ui': './src/hub-ui/' } })]
});
