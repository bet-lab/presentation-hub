/** 번들러가 따르는 import와 타입 검사기가 구체화한 필드에서 소스 표기만으로 놓치기 쉬운 경계를 확인한다. */
import { describe, expect, it } from 'vitest';
import { RULES } from './rules.ts';
import { analyze } from './source-files.ts';

const server = { path: 'src/slices/a/index.server.ts', text: 'export const secret = 1;' };
const target = "'../../slices/a/index.server.ts'";
const player = 'src/apps/player/main.ts';
const component = 'src/apps/player/Page.svelte';

describe('Svelte 스크립트별 이름 풀이', () => {
	const load = `const data = (require)(${target});`;
	const local = 'function require(ready: boolean) { return ready; }';
	/** 컴포넌트를 만들 때 실행하는 스크립트로 감싼다. */
	const instance = (text: string) => `<script lang="ts">${text}</script>`;
	/** 모듈을 불러올 때 한 번 실행하는 스크립트로 감싼다. */
	const module = (text: string) => `<script module lang="ts">${text}</script>`;

	it.each([
		module(load) + instance(local),
		instance(local) + module(load),
		instance('// 끝') + module(load),
		module('// 끝') + instance(`import(${target});`),
		module(load),
		instance(load)
	])('다른 스크립트의 선언이나 주석이 서버 경로를 가리지 않는다 %s', (text) => {
		expect(RULES['public-face']([server, { path: component, text }])).toMatchObject([{ path: component }]);
	});

	it.each([instance('// 끝 */'), module('// 끝 */')])('%s 뒤의 템플릿과 다음 줄의 원래 위치를 보존한다', (script) => {
		const text = script + '{ok ? a : b}\n{ok ? c : d}';
		expect(RULES['wiring-logic']([{ path: component, text }]).map((v) => v.line)).toEqual([1, 2]);
	});

	it.each([
		module(local) + instance('require(true);'),
		instance(local + ' require(true);'),
		module(local + ' require(true);'),
		module(local) + '{require(true)}'
	])('자기 선언과 모듈에서 가져온 이름은 지역 호출이다 %s', (text) => {
		expect(RULES['unresolved-import']([{ path: component, text }])).toEqual([]);
	});
});

describe('정적인 import 경로', () => {
	it('glob의 대상만 간선이 되며 경로를 제외하면 순서와 무관하게 빠진다', () => {
		const client = 'src/slices/a/index.ts';
		const patterns = ["'/src/slices/**/index*.ts'", "'!/src/**/*.server.ts'"];
		for (const order of [patterns, [...patterns].reverse()]) {
			const text = `import.meta.glob([${order.join(', ')}]);`;
			const files = [server, { path: client, text: '' }, { path: player, text }];
			expect(analyze(files).edges(player).map((edge) => edge.target)).toEqual([{ kind: 'repo', path: client }]);
			expect(RULES['unresolved-import'](files)).toEqual([]);
		}
	});

	it('glob은 호출 파일을 빼고 base, 대소문자, 숨김 파일 옵션을 적용한다', () => {
		const text = [
			"import.meta.glob('./*.ts');",
			"import.meta.glob('./*.TS', { base: '/src/apps/player', exhaustive: true, caseSensitive: false });"
		].join('\n');
		const visible = 'src/apps/player/card.ts';
		const hidden = 'src/apps/player/.data.ts';
		const files = [{ path: player, text }, { path: visible, text: '' }, { path: hidden, text: '' }];
		const edges = analyze(files).edges(player);
		expect(edges.map((e) => [e.line, e.target])).toEqual(expect.arrayContaining([
			[1, { kind: 'repo', path: visible }],
			[2, { kind: 'repo', path: hidden }],
			[2, { kind: 'repo', path: visible }]
		]));
		expect(edges).toHaveLength(3);
	});

	it('라우트 폴더 이름과 깊이가 달라도 상대 glob은 같은 파일을 직접 import한 것과 같다', () => {
		const names = ['(app)', '[id]', 'deck', '[[page]]', '[...path]'];
		for (const name of names) {
			for (const next of names) {
				const dir = `src/routes/${name}/${next}`;
				const path = `${dir}/+page.svelte`;
				const files = [`${dir}/one.server.ts`, `${dir}/nested/two.server.ts`, `src/routes/${name}/three.server.ts`]
					.map((path) => ({ path, text: 'export {};' }));
				/** 같은 가상 트리에서 각 식이 가져오는 경로를 비교한다. */
				const imports = (code: string) => analyze([...files, { path, text: `<script>${code}</script>` }])
					.edges(path).map((e) => e.target.kind === 'repo' ? e.target.path : e.target.kind).sort();
				const direct = imports("import './one.server.ts'; import './nested/two.server.ts'; import '../three.server.ts';");
				expect(imports("import.meta.glob(['./**/*.server.ts', '../*.server.ts']);"), dir).toEqual(direct);
			}
		}
	});

	it.each([
		"'/src/routes/(app)/*.server.ts'",
		"'../../routes/(app)/*.server.ts'",
		"'/src/routes/[id]/*.server.ts'",
		"'/src/routes/\\\\(app\\\\)/*.server.ts'",
		"'/src/routes/{a,b}/*.server.ts'",
		"'/src/routes/@(a|b)/*.server.ts'",
		"'/src/routes/a?/*.server.ts'",
		"['/src/routes/**/*.server.ts', '!/src/routes/(app)/*.server.ts']"
	])('검사가 Vite 와 같은 파일 집합을 얻는다고 말할 수 없는 글자가 패턴에 있으면 실패한다 %s', (args) => {
		const text = `import.meta.glob(${args}, { eager: true });`;
		expect(RULES['unresolved-import']([{ path: player, text }])).toMatchObject([
			{ message: expect.stringContaining('import.meta.glob') }
		]);
	});

	it.each(["'@alias/*.ts'", "'./*.ts', options", "'./*.ts', { base: root }"])('glob의 범위를 풀 수 없으면 실패한다 %s', (args) => {
		const text = `import.meta.glob(${args});`;
		expect(RULES['unresolved-import']([{ path: player, text }])).toMatchObject([
			{ message: expect.stringContaining('import.meta.glob') }
		]);
	});

	it('createRequire를 가져오면 그래프와 번들 양쪽의 한계를 알리고 다른 이름은 허용한다', () => {
		const text = "import { isBuiltin } from 'node:module';\nimport { createRequire as make } from 'module';";
		expect(RULES['unresolved-import']([{ path: player, text }])).toMatchObject([
			{ line: 2, message: expect.stringMatching(/createRequire.*그래프.*Vite.*번들/) }
		]);
	});

	it.each([
		"import Module from 'node:module';",
		"export * from 'module';",
		"const { createRequire } = await import('node:module');",
		"const { createRequire } = require('module');"
	])('createRequire가 딸려 오는 모듈 전체를 가져오면 실패한다 %s', (text) => {
		expect(RULES['unresolved-import']([{ path: player, text }])).toMatchObject([
			{ message: expect.stringContaining('createRequire') }
		]);
	});
});

describe('이스케이프를 풀어 읽는 import 그래프', () => {
	// 모든 글자 위치에서 같은 경로여야 한다. 파일에 다른 require 철자가 섞이면 원문 검색의 결함이 가려진다.
	it.each(['require', 'module.require', 'globalThis.require', 'import'])('%s의 한 글자를 바꿔 써도 서버로 닿는다', (name) => {
		const files = [...name].flatMap((ch, i) => {
			if (ch === '.') return [];
			const escaped = name.slice(0, i) + '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0') + name.slice(i + 1);
			return [{ path: `src/apps/player/p${i}.ts`, text: `${escaped}(${target});` }];
		});
		const found = RULES['public-face']([server, ...files]);
		expect(found.map((v) => v.path).sort()).toEqual(files.map((f) => f.path).sort());
	});

	it('이스케이프를 쓴 지역 함수는 전역이 아니다', () => {
		const text = String.raw`function requ\u0069re(x: boolean) { return x; } requ\u{69}re(true);`;
		expect(RULES['unresolved-import']([{ path: player, text }])).toEqual([]);
	});

	it('해석할 수 없는 타입 import는 허용한 동적 import 자리에 세지 않는다', () => {
		const path = 'src/slices/stage/player.client.ts';
		const text = 'type X = import(Path);';
		expect(RULES['unresolved-import']([{ path, text }])).toMatchObject([{ path, message: expect.stringContaining('해석하지 못했다') }]);
	});
});

const model = 'src/slices/a/step.model.ts';
const ports = 'src/slices/a/ports.ts';

describe('재귀와 유한한 제네릭 전개', () => {
	it.each([4, 10])('%i번째 필드까지 내려가 반환값의 Date와 원시 타입을 찾는다', (depth) => {
		/** 정해진 깊이에 닿기 전까지 매번 더 긴 튜플을 타입 인자로 쓴다. */
		const step = (last: string) =>
			`interface Step<T extends unknown[]> { item: T['length'] extends ${depth - 1} ? ${last} : Step<[...T, 0]> }\n` +
			'export type Read = () => Step<[]>;';
		const files = [{ path: ports, text: step('Date') }, { path: model, text: step('number') }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect.soft(RULES['port-data'](files)).toContainEqual(
			expect.objectContaining({ line: 2, message: expect.stringContaining('돌려주는 값이 포트로 오갈 수 없는 값') })
		);
		expect(RULES['no-primitive'](files)).toContainEqual(expect.objectContaining({ line: 2, message: '원시 타입을 돌려준다' }));
	});

	it.each(['port-data', 'no-primitive', 'no-discriminant'])('%s는 같은 인자로 돌아오면 멈추고 계속 커지면 이유를 알린다', (rule) => {
		const path = rule === 'port-data' ? ports : model;
		const text = [
			'export interface Box<T> { next: Box<T> }',
			'export interface Grow<T> { next: Grow<T[]> }',
			'type Trail<T> = { head: T; rest?: Trail<readonly T[]> };',
			'type Nest<T> = readonly Nest<readonly T[]>[];',
			'interface Ring<T> { link?: Link<readonly T[]> }',
			'interface Link<T> { ring?: Ring<T>; at: T }'
		].join('\n');
		const found = RULES[rule]([{ path, text }]);
		expect(found.some((v) => v.line === 1)).toBe(false);
		for (const line of [2, 3, 4, 5, 6]) {
			expect(found).toContainEqual(expect.objectContaining({ line, message: expect.stringMatching(/단계.*판정하지 못했다/) }));
		}
	});

	it.each(['port-data', 'no-primitive', 'no-discriminant'])('%s가 풀리지 않은 필드와 상속 타입을 통과시키지 않는다', (rule) => {
		const path = rule === 'port-data' ? ports : model;
		const text = 'export interface Data { item: Missing }\nexport interface Other extends Missing {}';
		const found = RULES[rule]([{ path, text }]);
		for (const line of [1, 2]) {
			expect(found).toContainEqual(expect.objectContaining({ line, message: expect.stringMatching(/판정하지 못했다/) }));
		}
	});
});

describe('상속·매핑한 타입의 실제 필드', () => {
	const size = { path: 'src/slices/a/size.values.ts', text: 'export class Size { declare private nominal: void; }' };
	const fromSize = "import type { Size } from './size.values.ts';\n";

	it.each(['boolean', "'playing' | 'paused'"])('.values.ts에서 상속·교차·매핑으로 얻은 필드 하나도 %s이면 거절한다', (type) => {
		const path = 'src/slices/a/playback.values.ts';
		const text = [
			`export interface Inherited extends Record<'value', ${type}> {}`,
			`export type Combined = Record<'value', unknown> & Record<'value', ${type}>;`,
			`export type Mapped = { [K in 'value']: ${type} };`
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		const found = RULES['no-discriminant'](files);
		for (const line of [1, 2, 3]) {
			expect.soft(found).toContainEqual(expect.objectContaining({ path, line, rule: 'no-discriminant' }));
		}
	});

	it('.values.ts의 값 클래스가 필드 하나를 계산된 이름으로 적어도 금지한 이름이면 거절한다', () => {
		const path = 'src/slices/a/phase.values.ts';
		const text = [
			"const KEY = 'status';",
			"export class Phase { declare private readonly nominal: void; readonly ['kind'] = 'playing'; }",
			'export class Step { declare private readonly nominal: void; readonly [KEY]: boolean = false; }',
			"export class Label { declare private readonly nominal: void; readonly ['text'] = 'playing'; }"
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		const found = RULES['no-discriminant'](files);
		expect(found.map((v) => v.line)).toEqual([2, 3]);
		expect(found.map((v) => v.message)).toEqual(['판별 필드가 있다: kind', '판별 필드가 있다: status']);
	});

	it.each(['boolean', "'playing' | 'paused'"])('.values.ts의 값 클래스가 물려받은 데이터 필드까지 둘을 가지면 %s 필드를 거절한다', (type) => {
		const path = 'src/slices/a/playback.values.ts';
		const value = type === 'boolean' ? 'false' : "'playing'";
		const text = [
			'class Base { declare private readonly baseBrand: void; readonly amount: number = 1; }',
			`export class Playback extends Base { declare private readonly brand: void; readonly active: ${type} = ${value}; }`,
			'class Marked { declare private readonly markedBrand: void; }',
			`export class Flag extends Marked { declare private readonly brand: void; readonly on: ${type} = ${value}; }`
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 기반 클래스가 표식만 가진 Flag 는 필드가 하나뿐이라 그대로 허용한다
		expect(RULES['no-discriminant'](files).map((v) => v.line)).toEqual([2]);
	});

	it.each(['boolean', "'playing' | 'paused'"])('.values.ts의 값 클래스가 %s 필드 하나를 물려받고 제 필드를 더하면 거절한다', (type) => {
		const path = 'src/slices/a/playback.values.ts';
		const value = type === 'boolean' ? 'false' : "'playing'";
		const text = [
			`class Base { declare private readonly baseBrand: void; readonly active: ${type} = ${value}; }`,
			'export class Derived extends Base { declare private readonly brand: void; readonly amount: number = 1; }',
			'class Box<T> { declare private readonly boxBrand: void; constructor(readonly value: T) {} }',
			`export class Filled extends Box<${type}> { declare private readonly brand: void; readonly amount: number = 1; }`,
			`class Hidden { declare private readonly hiddenBrand: void; readonly #on: ${type} = ${value}; on(): ${type} { return this.#on; } }`,
			'export class Wrapped extends Hidden { declare private readonly brand: void; readonly amount: number = 1; }'
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 기반 클래스 혼자서는 필드가 하나뿐이라 허용한다(1·3·5행). 물려받은 클래스는 여럿 가운데 하나라 거절한다
		expect(RULES['no-discriminant'](files).map((v) => v.line)).toEqual([2, 4, 6]);
	});

	it('.values.ts의 값 클래스가 물려받은 필드 하나를 같은 이름으로 다시 선언하면 여전히 필드 하나다', () => {
		const path = 'src/slices/a/playback.values.ts';
		const text = [
			'class Base { declare private readonly baseBrand: void; readonly active: boolean = false; }',
			'export class Again extends Base { declare private readonly brand: void; override readonly active: boolean = true; }',
			'export class Declared extends Base { declare private readonly brand: void; declare readonly active: boolean; }'
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['no-discriminant'](files)).toEqual([]);
	});

	it('.values.ts의 값 클래스가 기반을 소스의 클래스 선언까지 따라갈 수 없으면 필드 하나 예외를 주지 않는다', () => {
		const path = 'src/slices/a/playback.values.ts';
		const text = [
			'class A { declare private readonly a: void; readonly amount: number = 1; }',
			"const Mapped: new () => Record<'amount', number> = A;",
			'export class Derived extends Mapped { declare private readonly brand: void; readonly active: boolean = false; }',
			'const Erased: new () => {} = A;',
			'export class Hidden extends Erased { declare private readonly brand: void; readonly active: boolean = false; }',
			'class Empty { declare private readonly emptyBrand: void; }',
			'export class Flag extends Empty { declare private readonly brand: void; readonly on: boolean = false; }'
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 매핑한 타입과 빈 타입으로 가린 기반(3·5행)은 무엇을 보관하는지 알 수 없다. 실제로 빈 기반(7행)은 허용한다
		expect(RULES['no-discriminant'](files).map((v) => v.line)).toEqual([3, 5]);
	});

	it('.values.ts에서 이름 없이 기본으로 내보낸 값 클래스도 물려받은 필드를 같은 방식으로 센다', () => {
		const text = (child: string, base = 'readonly active: boolean = false;'): string => [
			`class Base { declare private readonly baseBrand: void; ${base} }`,
			`export default class extends Base { declare private readonly brand: void; ${child} }`
		].join('\n');
		const run = (source: string): number[] => {
			const files = [{ path: 'src/slices/a/playback.values.ts', text: source }];
			expect(analyze(files).typeErrors()).toEqual([]);
			return RULES['no-discriminant'](files).map((v) => v.line);
		};
		expect(run(text('readonly amount: number = 1;'))).toEqual([2]);
		expect(run(text('override readonly active: boolean = true;'))).toEqual([]);
		expect(run(text('readonly on: boolean = false;', ''))).toEqual([]);
	});

	it('.values.ts의 값 클래스가 라이브러리 클래스를 물려받아도 그 접근자를 보관하는 필드로 보고하지 않는다', () => {
		const path = 'src/slices/a/pattern.values.ts';
		const text = [
			'export class Pattern extends RegExp { declare private readonly brand: void; readonly amount: number = 1; }',
			'export class Strict extends RegExp { declare private readonly brand: void; readonly on: boolean = false; }'
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 라이브러리 기반은 무엇을 보관하는지 선언만으로 알 수 없어 필드 하나 예외만 주지 않는다(2행)
		expect(RULES['no-discriminant'](files).map((v) => [v.line, v.message])).toEqual([[2, 'boolean 필드가 있다: on']]);
	});

	it.each(['boolean', "'playing' | 'paused'"])('.values.ts의 값 클래스는 기반의 끝이 라이브러리 클래스여도 소스의 클래스에서 물려받은 %s 필드를 본다', (type) => {
		const path = 'src/slices/a/pattern.values.ts';
		const text = [
			'class Base<T> extends RegExp { declare private readonly baseBrand: void; readonly active?: T; }',
			`export class Child extends Base<${type}> { declare private readonly brand: void; readonly amount: number = 1; }`,
			'export class Plain extends Base<number> { declare private readonly brand: void; readonly amount: number = 1; }'
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 예외를 줄지와 물려받은 필드를 볼지는 따로다. 라이브러리의 속성은 보고하지 않고 소스의 필드만 본다
		expect(RULES['no-discriminant'](files).map((v) => v.line)).toEqual([2]);
	});

	it('.values.ts의 값 클래스의 기반에 네임스페이스나 메서드만 가진 인터페이스를 합쳐도 필드 하나 예외는 그대로다', () => {
		const base = {
			path: 'src/slices/a/base.values.ts',
			text: 'export class Base { declare private readonly baseBrand: void; }'
		};
		const path = 'src/slices/a/playback.values.ts';
		const text = [
			"import { Base } from './base.values.ts';",
			"declare module './base.values.ts' { interface Base { show?(): void; } }",
			'export class Flag extends Base { declare private readonly brand: void; readonly active: boolean = false; }',
			'class Named { declare private readonly namedBrand: void; }',
			'namespace Named { export const unit = 1; }',
			'export class Unit extends Named { declare private readonly brand: void; readonly on: boolean = false; }',
			'class Wide { declare private readonly wideBrand: void; }',
			'interface Wide { readonly extra?: number; }',
			'export class Extra extends Wide { declare private readonly brand: void; readonly on: boolean = false; }'
		].join('\n');
		const files = [{ path, text }, base];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 합친 인터페이스가 속성을 더하면(8행) 그 속성도 필드로 세어 9행은 둘 가운데 하나가 된다
		expect(RULES['no-discriminant'](files).map((v) => [v.path, v.line])).toEqual([[path, 9]]);
	});

	it('.values.ts의 값 클래스가 물려받은 필드의 이름은 비공개 이름일 때만 # 을 떼고 본다', () => {
		const path = 'src/slices/a/phase.values.ts';
		const text = [
			"class Quoted { declare private readonly quotedBrand: void; readonly '__#23@#kind': number = 1; }",
			'export class Plain extends Quoted { declare private readonly brand: void; readonly amount: number = 1; }',
			'class Secret { declare private readonly secretBrand: void; readonly #kind: number = 1; kind(): number { return this.#kind; } }',
			'export class Wrapped extends Secret { declare private readonly brand: void; readonly amount: number = 1; }'
		].join('\n');
		const files = [{ path, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		// 따옴표로 적은 공개 이름(1·2행)은 그대로 읽는다. 비공개 #kind 는 제 클래스(3행)와 물려받은 클래스(4행)에서 kind 로 읽는다
		expect(RULES['no-discriminant'](files).map((v) => [v.line, v.message])).toEqual([
			[3, '판별 필드가 있다: kind'],
			[4, '판별 필드가 있다: kind']
		]);
	});

	it('제네릭 클래스의 비공개 필드에 실제로 보관하는 타입만 판정한다', () => {
		const text = fromSize + [
			'class Box<T> { #item?: T }',
			'class Tag<T> { declare private nominal: T }',
			'export type Good = Box<Size> | Tag<number>;',
			'export type Bad = Box<readonly number[]>;'
		].join('\n');
		const files = [size, { path: model, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['no-primitive'](files)).toMatchObject([{ path: model, line: 5 }]);
	});

	it('시그니처에서 제약을 선언만 해도 원시 타입을 잡는다', () => {
		const text = 'export type Reset<T extends number> = () => void;\nexport function clear<T extends string>(): void {}';
		expect(RULES['no-primitive']([{ path: model, text }]).map((v) => v.line)).toEqual([1, 2]);
	});

	it('열쇠의 원래 타입이 Size여도 물려받은 값이 number면 내보낸 선언에서 잡는다', () => {
		const text = fromSize + 'type Numeric<T> = { [K in keyof T]: number };\n' +
			'export interface Limits extends Numeric<{ lo: Size; hi: Size }> {}';
		const index = { path: 'src/slices/a/index.ts', text: "export type { Limits } from './step.model.ts';" };
		const files = [size, { path: model, text }, index];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['no-primitive'](files)).toContainEqual(expect.objectContaining({ path: model, line: 3 }));
	});

	it('인터페이스의 중첩 필드와 교차 타입에서 물려받은 중첩 필드를 똑같이 본다', () => {
		const text = fromSize + "export interface State { sub: Record<'status', Size> }\n" +
			"type Parts = { a: Size } & { b: Record<'kind', Size> };\nexport interface Mixed extends Parts {}";
		const files = [size, { path: model, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		const found = RULES['no-discriminant'](files);
		expect.soft(found).toContainEqual(expect.objectContaining({ line: 2, message: '판별 필드가 있다: status' }));
		expect(found).toContainEqual(expect.objectContaining({ line: 4, message: '판별 필드가 있다: kind' }));
	});

	it('물려받은 메서드의 반환 타입도 구체화한 뒤 확인한다', () => {
		const text = fromSize + 'interface Result<T> { read(): T }\n' +
			"export interface Tagged extends Result<Record<'status', Size>> {}\n" +
			'export interface Count extends Result<number> {}';
		const files = [size, { path: model, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect.soft(RULES['no-discriminant'](files)).toContainEqual(expect.objectContaining({ line: 3 }));
		expect(RULES['no-primitive'](files)).toContainEqual(expect.objectContaining({ line: 4 }));
	});

	it.each([
		"Pick<Window, 'fetch'>",
		"Omit<Pick<Window, 'fetch' | 'name'>, 'name'>",
		"Partial<Pick<Window, 'fetch'>>",
		"Required<Partial<Pick<Window, 'fetch'>>>"
	])('lib에서 가져온 %s 포트의 인자와 반환값을 모두 본다', (type) => {
		const files = [{ path: ports, text: `export type Ports = ${type};` }];
		expect(analyze(files).typeErrors()).toEqual([]);
		const messages = RULES['port-data'](files).map((v) => v.message);
		expect(messages).toEqual(
			expect.arrayContaining([expect.stringMatching(/fetch.*인자/), expect.stringMatching(/fetch.*돌려주는 값/)])
		);
	});

	it('읽기 전용 묶음의 함수가 읽기 전용 바이트를 돌려줄 수 있다', () => {
		const text = 'export type Ports = Readonly<{ read: () => Readonly<Uint8Array> }>;';
		const files = [{ path: ports, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['port-data'](files)).toEqual([]);
	});

	it('여러 번 다시 내보낸 포트는 ports.ts의 해당 export 줄에서 보고한다', () => {
		const files = [
			{ path: model, text: 'export type Load = () => Promise<Date>;\nexport default interface Hidden { read(): unknown }' },
			{ path: 'src/slices/a/api.model.ts', text: "export type { Load as Read } from './step.model.ts';" },
			{ path: ports, text: "export type Save = () => void;\nexport * from './api.model.ts';" }
		];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['port-data'](files)).toMatchObject([
			{ path: ports, line: 2, message: expect.stringMatching(/Read.*돌려주는 값/) }
		]);
	});

	it('순환하는 네임스페이스를 한 번만 따라가 타입으로만 있는 포트도 검사한다', () => {
		const files = [
			{ path: model, text: "export * as Again from './ports.ts';\nexport type Load = () => unknown;" },
			{ path: ports, text: "export * as Media from './step.model.ts';" }
		];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['port-data'](files)).toMatchObject([
			{ path: ports, line: 1, message: expect.stringMatching(/Media\.Load.*돌려주는 값/) }
		]);
	});

	it('Promise 별칭은 메서드 대신 반환 데이터만 보고 인자에서는 허용하지 않는다', () => {
		const text = [
			'type Reply<T> = Promise<{ data: T }>;',
			'export type Load = () => Reply<string>;',
			'export type Read = () => Reply<Date>;',
			'export type Save = (input: Reply<string>) => void;'
		].join('\n');
		const files = [{ path: ports, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['port-data'](files)).toMatchObject([
			{ line: 3, message: expect.stringMatching(/Read.*돌려주는 값/) },
			{ line: 4, message: expect.stringMatching(/Save.*인자 input/) }
		]);
	});

	it('재귀하는 JSON과 바이트를 담은 객체, 바이트 스트림, 문자열만 다루는 lib 포트가 통과한다', () => {
		const text = [
			'interface Tree { children: readonly Tree[] }',
			'interface Payload { bytes: Uint8Array; rows: readonly Readonly<Uint8Array>[] }',
			'export type Read = () => Payload;',
			'type Stream = ReadableStream<Uint8Array>;',
			'export type Open = () => Stream;',
			"export type Decode = Pick<Window, 'atob'>;",
			'type Json = string | number | boolean | null | Json[] | { [k: string]: Json };',
			'export type Store = (tree: Tree, bytes: Readonly<Uint8Array>) => Promise<Json>;'
		].join('\n');
		const files = [{ path: ports, text }];
		expect(analyze(files).typeErrors()).toEqual([]);
		expect(RULES['port-data'](files)).toEqual([]);
	});
});
