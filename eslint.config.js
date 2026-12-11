import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import ts from 'typescript-eslint';
import { boundaryConfigs } from './eslint/boundaries.js';

export default ts.config(
	{ ignores: ['.svelte-kit/', 'build/', 'node_modules/', '.superpowers/', 'playwright-report/', 'test-results/'] },
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	{ languageOptions: { globals: { ...globals.browser, ...globals.node } } },
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { parser: ts.parser } }
	},
	...boundaryConfigs({
		sceneFiles: ['src/scenes/**', 'examples/content/scenes/**', 'tests/fixtures/content/scenes/**']
	})
);
