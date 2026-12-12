import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import ts from 'typescript-eslint';

export default ts.config(
	{
		ignores: [
			'.svelte-kit/',
			'build/',
			'node_modules/',
			'.superpowers/',
			'playwright-report/',
			'test-results/',
			// 일부러 틀리게 쓴 예시와 제 의존성을 가진 바깥 내용
			'tests/architecture/fixtures/',
			'tests/fixtures/content/',
			'examples/content/',
			'skills/*/examples/'
		]
	},
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	{ languageOptions: { globals: { ...globals.browser, ...globals.node } } },
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { parser: ts.parser } }
	}
);
