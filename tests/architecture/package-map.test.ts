import { describe, expect, it } from 'vitest';
import { exportsEverywhere, importsEverywhere, resolveExports, resolveImports } from './package-map.ts';

const NODE_IMPORT = new Set(['node', 'import', 'module-sync', 'node-addons']);
const NODE_REQUIRE = new Set(['node', 'require', 'module-sync', 'node-addons']);
const file = (target: string) => ({ kind: 'file', target });
const NONE = { kind: 'none' };
const INVALID = expect.objectContaining({ kind: 'invalid' });
const SPLIT = { kind: 'split' };

describe('exports 풀이: 열쇠와 조건', () => {
	const TWO = { '.': './index.ts', './core': './core.ts' };

	it('열쇠 . 와 하위 경로는 적힌 차례와 무관하게 제 대상으로 풀린다', () => {
		for (const exports of [TWO, { './core': './core.ts', '.': './index.ts' }]) {
			expect(exportsEverywhere(exports, '.', 'import')).toEqual(file('./index.ts'));
			expect(exportsEverywhere(exports, './core', 'import')).toEqual(file('./core.ts'));
			expect(exportsEverywhere(exports, './define', 'import')).toEqual(NONE);
		}
	});

	it('조건은 적힌 차례로 고르고, 맞는 것이 없으면 바깥의 다음 조건으로 넘어간다', () => {
		expect(resolveExports({ default: './a.ts', import: './b.ts' }, '.', NODE_IMPORT)).toEqual(file('./a.ts'));
		expect(resolveExports({ import: './b.ts', default: './a.ts' }, '.', NODE_IMPORT)).toEqual(file('./b.ts'));
		expect(resolveExports({ import: { worker: './b.ts' }, default: './a.ts' }, '.', NODE_IMPORT)).toEqual(file('./a.ts'));
		expect(resolveExports({ worker: './a.ts' }, '.', NODE_IMPORT)).toEqual(NONE);
		// types 는 TypeScript 만 켠다
		expect(exportsEverywhere({ types: './a.d.ts', default: './a.ts' }, '.', 'import')).toEqual(file('./a.ts'));
	});

	it('열쇠 없이 적은 exports 는 뿌리만 내준다', () => {
		expect(exportsEverywhere('./index.ts', '.', 'import')).toEqual(file('./index.ts'));
		expect(exportsEverywhere('./index.ts', './core', 'import')).toEqual(NONE);
		expect(exportsEverywhere({ import: './index.ts' }, './core', 'import')).toEqual(NONE);
	});

	it('패턴은 * 앞부분이 긴 것부터 맞고, null 은 내주지 않는다는 뜻이다', () => {
		for (const exports of [
			{ '.': './index.ts', './*': './*.ts', './internal/*': null },
			{ './internal/*': null, './*': './*.ts', '.': './index.ts' }
		]) {
			expect(exportsEverywhere(exports, './core', 'import')).toEqual(file('./core.ts'));
			expect(exportsEverywhere(exports, './internal/secret', 'import')).toEqual(NONE);
		}
		// 글자 그대로의 열쇠는 패턴보다 먼저다
		expect(exportsEverywhere({ './*': './internal/*.ts', './core': './core.ts' }, './core', 'import')).toEqual(
			file('./core.ts')
		);
	});

	it('환경에 따라 대상이 달라지면 갈린 것으로 돌려준다', () => {
		expect(exportsEverywhere({ browser: './b.ts', default: './a.ts' }, '.', 'import')).toEqual(SPLIT);
		expect(exportsEverywhere({ browser: './a.ts', node: './a.ts', default: './a.ts' }, '.', 'import')).toEqual(
			file('./a.ts')
		);
		// 한 환경에서만 내주는 것도 갈린 것이다
		expect(exportsEverywhere({ node: './a.ts' }, '.', 'import')).toEqual(SPLIT);
	});
});

describe('exports 풀이: Node 가 받지 않거나 풀이기마다 다를 수 있는 꼴은 풀지 않는다', () => {
	it.each([
		['./ 뒤에 . 마디가 있는 대상', '././core.ts'],
		['./ 뒤에 .. 마디가 있는 대상', './a/../core.ts'],
		['빈 마디가 있는 대상', './a//core.ts'],
		['node_modules 마디가 있는 대상', './node_modules/x/index.js'],
		['대소문자를 바꾼 node_modules 마디', './Node_Modules/x/index.js'],
		['퍼센트 부호화가 든 대상', './%2e%2e/core.ts'],
		['역슬래시가 든 대상', './a\\core.ts'],
		['./ 로 시작하지 않는 대상', 'core.ts'],
		['패키지 밖을 가리키는 대상', '../platform/index.ts'],
		['문자열·객체·배열·null 이 아닌 대상', 7]
	])('%s', (_, target) => {
		expect(resolveExports(target, '.', NODE_IMPORT)).toEqual(INVALID);
		expect(exportsEverywhere({ '.': target }, '.', 'import')).toEqual(INVALID);
	});

	it('배열은 맞는 조건이 없는 항목과 null 을 넘어가 처음 풀리는 대상을 고른다', () => {
		expect(resolveExports([{ worker: './core.ts' }, './index.ts'], '.', NODE_IMPORT)).toEqual(file('./index.ts'));
		expect(resolveExports([null, './core.ts'], '.', NODE_IMPORT)).toEqual(file('./core.ts'));
		// 끝까지 풀리는 것이 없으면 내주지 않는 것이다
		expect(resolveExports([null, { worker: './core.ts' }], '.', NODE_IMPORT)).toEqual(NONE);
	});

	it('배열의 틀린 대상을 넘어가 다음 것을 고르지 않는다. Node 는 넘어가지만 다른 풀이기가 같다고 말할 수 없다', () => {
		expect(resolveExports(['././core.ts', './index.ts'], '.', NODE_IMPORT)).toEqual(INVALID);
		expect(resolveExports(['bad', './core.ts'], '.', NODE_IMPORT)).toEqual(INVALID);
		// 앞에서 이미 풀렸으면 뒤의 틀린 대상은 보지 않는다
		expect(resolveExports(['./index.ts', '././core.ts'], '.', NODE_IMPORT)).toEqual(file('./index.ts'));
	});

	it('빈 배열은 내주지 않는다는 뜻이고, 뒤의 조건으로 넘어가지 않는다', () => {
		expect(resolveExports({ import: [], default: './core.ts' }, '.', NODE_IMPORT)).toEqual(NONE);
		expect(resolveExports([], '.', NODE_IMPORT)).toEqual(NONE);
	});

	it('조건 객체에 숫자 꼴 열쇠가 있으면 받지 않는다', () => {
		expect(resolveExports({ '0': './index.ts', default: './core.ts' }, '.', NODE_IMPORT)).toEqual(INVALID);
		expect(resolveExports({ '.': { '12': './index.ts', default: './core.ts' } }, '.', NODE_IMPORT)).toEqual(INVALID);
		// 0 으로 시작하는 수 글자와 수가 아닌 글자는 조건 이름이다
		expect(resolveExports({ '01': './index.ts', default: './core.ts' }, '.', NODE_IMPORT)).toEqual(file('./core.ts'));
	});

	it('하위 경로 열쇠와 조건 열쇠를 섞어 적은 exports 는 받지 않는다', () => {
		expect(resolveExports({ '.': './index.ts', default: './core.ts' }, '.', NODE_IMPORT)).toEqual(INVALID);
	});

	it('/ 로 끝나는 하위 경로와, 패턴에 맞춘 조각이 패키지 밖을 가리킬 수 있는 경우는 받지 않는다', () => {
		const exports = { '.': './index.ts', './*': './*.ts' };
		expect(resolveExports(exports, './lib/', NODE_IMPORT)).toEqual(INVALID);
		expect(resolveExports(exports, './a/../b', NODE_IMPORT)).toEqual(INVALID);
		expect(resolveExports(exports, './node_modules/x', NODE_IMPORT)).toEqual(INVALID);
		expect(resolveExports(exports, './a/b', NODE_IMPORT)).toEqual(file('./a/b.ts'));
	});
});

describe('exports 풀이: require 로 부를 때', () => {
	const exports = { require: './index.ts', default: './core.ts' };

	it('Node 가 CommonJS 로 풀면 require 조건이 켜진다', () => {
		expect(resolveExports(exports, '.', NODE_REQUIRE)).toEqual(file('./index.ts'));
		expect(resolveExports(exports, '.', NODE_IMPORT)).toEqual(file('./core.ts'));
	});

	it('require 로 부른 것은 import 조건과 require 조건에서 같은 대상일 때만 푼다', () => {
		expect(exportsEverywhere(exports, '.', 'import')).toEqual(file('./core.ts'));
		expect(exportsEverywhere(exports, '.', 'require')).toEqual(SPLIT);
		expect(exportsEverywhere({ '.': './index.ts' }, '.', 'require')).toEqual(file('./index.ts'));
	});
});

describe('imports 풀이', () => {
	it('글자 그대로의 열쇠와 패턴을 exports 와 같은 차례로 푼다', () => {
		const imports = { '#a/*': './src/slices/a/*', '#kit': './src/scene-kit/core.ts' };
		expect(importsEverywhere(imports, '#kit', 'import')).toEqual(file('./src/scene-kit/core.ts'));
		expect(importsEverywhere(imports, '#a/width.values.ts', 'import')).toEqual(file('./src/slices/a/width.values.ts'));
		expect(importsEverywhere(imports, '#none', 'import')).toEqual(NONE);
		expect(importsEverywhere(undefined, '#kit', 'import')).toEqual(NONE);
	});

	it('조건에 따라 대상이 갈리면 갈린 것으로 돌려준다', () => {
		const byNode = { '#k': { node: './src/scene-kit/index.ts', default: './src/slices/playback/ok.client.ts' } };
		expect(resolveImports(byNode, '#k', NODE_IMPORT)).toEqual(file('./src/scene-kit/index.ts'));
		expect(importsEverywhere(byNode, '#k', 'import')).toEqual(SPLIT);
		const byRequire = { '#k': { require: './src/scene-kit/index.ts', default: './src/scene-kit/core.ts' } };
		expect(importsEverywhere(byRequire, '#k', 'import')).toEqual(file('./src/scene-kit/core.ts'));
		expect(importsEverywhere(byRequire, '#k', 'require')).toEqual(SPLIT);
	});

	it('types 조건은 어느 실행 환경에도 없다. 실행 때의 대상으로 푼다', () => {
		const imports = { '#k': { types: './src/slices/playback/ok.client.ts', default: './src/scene-kit/index.ts' } };
		expect(importsEverywhere(imports, '#k', 'import')).toEqual(file('./src/scene-kit/index.ts'));
	});

	it('./ 로 시작하지 않는 대상은 다른 패키지의 이름이다. 패키지 밖의 경로와 URL 은 받지 않는다', () => {
		expect(importsEverywhere({ '#dep': 'valibot' }, '#dep', 'import')).toEqual({ kind: 'package', spec: 'valibot' });
		expect(importsEverywhere({ '#dep/*': 'valibot/*' }, '#dep/x', 'import')).toEqual({ kind: 'package', spec: 'valibot/x' });
		for (const target of ['../outside.ts', '/abs/outside.ts', 'file:///abs/outside.ts', '././a.ts', './a/../b.ts']) {
			expect(importsEverywhere({ '#k': target }, '#k', 'import'), target).toEqual(INVALID);
		}
	});

	it('# 하나와 #/ 로 시작하는 이름은 받지 않는다', () => {
		const imports = { '#': './a.ts', '#/*': './src/*' };
		expect(importsEverywhere(imports, '#', 'import')).toEqual(INVALID);
		expect(importsEverywhere(imports, '#/a.ts', 'import')).toEqual(INVALID);
	});
});
