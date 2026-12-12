import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// svelte.config.js 는 두지 않는다. 어댑터는 여기서 준다.
export default defineConfig({
	plugins: [sveltekit({ adapter: adapter() })]
});
