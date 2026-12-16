import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import ts from 'typescript-eslint';
import design from './lint/eslint-rules/index.ts';
import { GENERATED, HUB_COMPONENT_FILES, HUB_SCRIPT_FILES, RAW_VALUE_EXCEPTIONS } from './lint/design-scope.ts';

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
			'tests/fixtures/design-lint/',
			'examples/content/',
			'skills/*/examples/',
			// shadcn-svelte CLI 가 만든 부품(src/hub-ui/ui). 손으로 고치지 않고 CLI 로 다시 만든다(ADR-0017 규칙 4)
			...GENERATED
		]
	},
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	{ languageOptions: { globals: { ...globals.browser, ...globals.node } } },
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { parser: ts.parser } }
	},
	// 디자인 규칙 린트(허브 화면 계획 10절). 거는 자리와 예외는 lint/design-scope.ts 한 곳에 있다.
	// <style>·CSS 파일·정적 style 속성은 stylelint.config.js 가 같은 이름의 규칙으로 본다
	{
		files: HUB_SCRIPT_FILES,
		plugins: { design },
		rules: {
			'design/no-raw-design-value': 'error',
			'design/no-rounded-side-line': 'error',
			'design/no-arrow-beside-label': 'error',
			'design/no-scene-variable': 'error'
		}
	},
	// 규칙 4: 부품 파일이 400줄을 넘으면 경고한다(pnpm lint 를 실패시키지 않는다)
	{
		files: HUB_COMPONENT_FILES,
		rules: { 'max-lines': ['warn', { max: 400, skipBlankLines: false, skipComments: false }] }
	},
	// 규칙 1 의 예외 파일. ESLint 는 빈 files 를 받지 않으므로 예외가 있을 때만 건다
	...(RAW_VALUE_EXCEPTIONS.length > 0
		? [{ files: RAW_VALUE_EXCEPTIONS.map((e) => e.file), rules: { 'design/no-raw-design-value': 'off' } }]
		: [])
);
