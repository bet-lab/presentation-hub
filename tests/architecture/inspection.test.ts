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

// ---------- scene-kit 의 두 면과 exports 풀이 ----------

const KIT = '@presentation-hub/scene-kit';
const TWO_FACES = { '.': './index.ts', './core': './core.ts' };

/** Svelte 없는 core 와, 거기에 어댑터를 더한 전체 면을 가진 scene-kit. 같은 경로의 파일은 뒤의 것으로 바꾼다. */
const sceneKit = (extra: Record<string, string> = {}, exports: unknown = TWO_FACES): { path: string; text: string }[] => {
	const files: Record<string, string> = {
		'pnpm-workspace.yaml': "packages:\n  - 'src/scene-kit'\n",
		'src/scene-kit/package.json': JSON.stringify({ name: KIT, type: 'module', exports }),
		'src/scene-kit/contract.ts': 'export type Scene = { mount: () => void };',
		'src/scene-kit/define.ts': 'export const defineScene = <T>(scene: T): T => scene;',
		'src/scene-kit/core.ts': "export type { Scene } from './contract.ts';\nexport { defineScene } from './define.ts';",
		'src/scene-kit/index.ts': "export * from './core.ts';\nexport { svelteScene } from './svelte-scene.svelte.ts';",
		'src/scene-kit/svelte-scene.svelte.ts': "import { mount } from 'svelte';\nexport const svelteScene = mount;",
		...extra
	};
	return Object.entries(files).map(([path, text]) => ({ path, text }));
};

describe('engine-no-svelte: scene-kit 을 거쳐 svelte 에 닿는 길', () => {
	const rule = RULES['engine-no-svelte'];
	const at = (path: string, text: string, extra: Record<string, string> = {}) => rule([...sceneKit(extra), { path, text }]);

	it.each([
		['값 import', `import { defineScene } from '${KIT}';`],
		['타입 전용 import', `import type { Scene } from '${KIT}';`],
		['이름마다 type 을 단 import', `import { type Scene } from '${KIT}';`],
		['부수 효과 import', `import '${KIT}';`],
		['export *', `export * from '${KIT}';`],
		['타입 다시 내보내기', `export type { Scene } from '${KIT}';`],
		['동적 import()', `export const load = () => import('${KIT}');`],
		['타입 자리의 import()', `export type Kit = typeof import('${KIT}');`],
		['require()', `export const kit = require('${KIT}');`],
		['상대 경로로 적은 전체 면', "import { defineScene } from '../../scene-kit/index.ts';"],
		['어댑터 파일을 경로로 바로', "import { svelteScene } from '../../scene-kit/svelte-scene.svelte.ts';"],
		['glob 으로 모은 scene-kit 파일', "export const all = import.meta.glob('../../scene-kit/*.ts');"]
	])('엔진 슬라이스가 전체 면에 닿으면 걸린다: %s', (_, text) => {
		for (const slice of ['timeline', 'playback', 'stage', 'presenter-link']) {
			const path = `src/slices/${slice}/mount.client.ts`;
			// glob 은 한 줄에서 여러 파일에 닿는다. 걸린 것은 모두 그 줄이다
			const found = at(path, text);
			expect(found.length, slice).toBeGreaterThan(0);
			for (const violation of found) expect(violation, slice).toMatchObject({ rule: 'engine-no-svelte', path, line: 1 });
		}
	});

	it.each([
		['값 import', `import { defineScene } from '${KIT}/core';`],
		['타입 전용 import', `import type { Scene } from '${KIT}/core';`],
		['상대 경로', "import { defineScene } from '../../scene-kit/core.ts';"],
		['동적 import()', `export const load = () => import('${KIT}/core');`],
		['svelte 가 아닌 패키지', "import * as v from 'valibot';\nexport const N = v.number();"]
	])('core 면과 다른 패키지는 통과한다: %s', (_, text) => {
		expect(at('src/slices/stage/mount.client.ts', text)).toEqual([]);
	});

	it('엔진이 아닌 슬라이스가 전체 면을 import해도 이 규칙은 걸지 않는다', () => {
		expect(at('src/slices/catalog/list.client.ts', `import { svelteScene } from '${KIT}';`)).toEqual([]);
	});

	const stage = 'src/slices/stage/mount.client.ts';
	const useCore = `import { defineScene } from '${KIT}/core';`;
	const core = 'src/scene-kit/core.ts';

	it.each([
		[
			'다시 내보내기를 두 번 거친 svelte/store',
			{
				[core]: "export * from './a.ts';",
				'src/scene-kit/a.ts': "export * from './b.ts';",
				'src/scene-kit/b.ts': "export { writable } from 'svelte/store';"
			}
		],
		[
			'import 문이 없는 .svelte.js',
			{ [core]: "export { count } from './runes.svelte.js';", 'src/scene-kit/runes.svelte.js': 'export const count = 0;' }
		],
		['전체 면으로 되돌아가는 다시 내보내기', { [core]: "export * from './index.ts';" }],
		['타입 전용으로 적은 svelte', { [core]: "export type { Component } from 'svelte';" }],
		['.svelte 컴포넌트', { [core]: "export { default as Card } from './Card.svelte';", 'src/scene-kit/Card.svelte': '<p>card</p>' }]
	])('core 면이 svelte 에 닿으면 core.ts 와 그것을 쓰는 엔진 슬라이스가 걸린다: %s', (_, extra) => {
		const found = at(stage, useCore, extra);
		expect(found).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ rule: 'engine-no-svelte', path: stage, line: 1 }),
				expect.objectContaining({ rule: 'engine-no-svelte', path: core, line: 1 })
			])
		);
	});

	it('core 면은 엔진 슬라이스가 쓰지 않아도 svelte 에 닿으면 걸린다', () => {
		const files = sceneKit({ [core]: "export { tick } from 'svelte';" });
		expect(rule(files)).toMatchObject([{ rule: 'engine-no-svelte', path: core, line: 1 }]);
		expect(rule(sceneKit())).toEqual([]);
	});

	it.each([
		['Svelte 에 기대는 패키지', "import { error } from '@sveltejs/kit';\nexport const fail = error;", {}],
		['SvelteKit 이 내주는 $app 모듈', "import { page } from '$app/state';\nexport const current = page;", {}],
		[
			'platform 을 거친 svelte',
			"import { clock } from '../../platform/clock.server.ts';\nexport const now = clock;",
			{ 'src/platform/clock.server.ts': "import { readable } from 'svelte/store';\nexport const clock = readable(0);" }
		],
		[
			'hub-ui 의 컴포넌트',
			"import Button from '../../hub-ui/Button.svelte';\nexport const button = Button;",
			{ 'src/hub-ui/Button.svelte': '<button>ok</button>' }
		],
		[
			'hub-ui 의 .ts 를 거친 컴포넌트',
			"import { Button } from '../../hub-ui/index.ts';\nexport const button = Button;",
			{
				'src/hub-ui/index.ts': "export { default as Button } from './Button.svelte';",
				'src/hub-ui/Button.svelte': '<button>ok</button>'
			}
		]
	])('scene-kit 밖의 길로 svelte 에 닿아도 걸린다: %s', (_, text, extra) => {
		const path = 'src/slices/playback/state.server.ts';
		expect(at(path, text, extra)).toMatchObject([{ rule: 'engine-no-svelte', path, line: 1 }]);
	});

	it('같은 엔진 슬라이스의 파일을 거친 길은 svelte 를 import한 그 파일에서만 보고한다', () => {
		const files = [
			...sceneKit(),
			{ path: 'src/slices/stage/index.ts', text: "export { mountScene } from './mount.client.ts';" },
			{ path: stage, text: `import { defineScene } from '${KIT}';\nexport const mountScene = defineScene;` }
		];
		expect(rule(files)).toMatchObject([{ path: stage, line: 1 }]);
	});
});

describe('scene-kit-user: scene-kit 에 닿는 슬라이스와 그 대상', () => {
	const rule = RULES['scene-kit-user'];
	const at = (path: string, text: string, extra: Record<string, string> = {}, exports: unknown = TWO_FACES) =>
		rule([...sceneKit(extra, exports), { path, text }]);

	it.each([
		`import type { Scene } from '${KIT}';`,
		`import { defineScene } from '${KIT}/core';`,
		"import type { Scene } from '../../scene-kit/index.ts';",
		"import { defineScene } from '../../scene-kit/core.ts';",
		`export const load = () => import('${KIT}/core');`
	])('stage 는 두 공개 진입점을 이름으로도 경로로도 import한다: %s', (text) => {
		expect(at('src/slices/stage/mount.client.ts', text)).toEqual([]);
	});

	it.each([
		["import type { Scene } from '../../scene-kit/contract.ts';", TWO_FACES],
		["import { defineScene } from '../../scene-kit/define.ts';", TWO_FACES],
		["import { svelteScene } from '../../scene-kit/svelte-scene.svelte.ts';", TWO_FACES],
		["export const all = import.meta.glob('../../scene-kit/*.ts');", TWO_FACES],
		// exports 가 다른 하위 경로를 내줘도 공개 진입점은 둘뿐이다
		[`import type { Scene } from '${KIT}/internal';`, { ...TWO_FACES, './internal': './contract.ts' }],
		[`import { defineScene } from '${KIT}/define';`, { ...TWO_FACES, './*': './*.ts' }]
	])('stage 가 두 진입점이 아닌 scene-kit 파일에 닿으면 걸린다: %s', (text, exports) => {
		// 시험 파일도 슬라이스의 코드다
		for (const path of ['src/slices/stage/mount.client.ts', 'src/slices/stage/mount.test.ts']) {
			const found = at(path, text, {}, exports);
			expect(found.length).toBeGreaterThan(0);
			for (const violation of found) expect(violation).toMatchObject({ rule: 'scene-kit-user', path, line: 1 });
			// 두 진입점은 걸린 대상에 없다
			for (const violation of found) expect(violation.message).not.toMatch(/scene-kit\/(index|core)\.ts$/);
		}
	});

	it.each([
		`import type { Scene } from '${KIT}/core';`,
		`import { defineScene } from '${KIT}/core';`,
		`import type { Scene } from '${KIT}';`,
		"import { defineScene } from '../../scene-kit/core.ts';",
		`export const load = () => import('${KIT}/core');`,
		`export type Kit = typeof import('${KIT}/core');`,
		`export * from '${KIT}/core';`
	])('stage 가 아닌 슬라이스는 엔진이든 아니든 어느 면에도 닿지 못한다: %s', (text) => {
		for (const slice of ['timeline', 'playback', 'presenter-link', 'scene-catalog', 'stage-build']) {
			const path = `src/slices/${slice}/thing.client.ts`;
			expect(at(path, text), slice).toMatchObject([{ rule: 'scene-kit-user', path, line: 1 }]);
		}
	});

	it('슬라이스 밖의 파일을 거쳐 닿아도 같은 판정이다', () => {
		const relay = { 'src/platform/kit.server.ts': `export { defineScene } from '${KIT}/core';` };
		const deep = { 'src/platform/kit.server.ts': "export { defineScene } from '../scene-kit/define.ts';" };
		const text = "import { defineScene } from '../../platform/kit.server.ts';\nexport const d = defineScene;";
		const other = 'src/slices/scene-catalog/scan.server.ts';
		expect(at(other, text, relay)).toMatchObject([{ rule: 'scene-kit-user', path: other, line: 1 }]);
		const stage = 'src/slices/stage/scan.server.ts';
		expect(at(stage, text, relay)).toEqual([]);
		expect(at(stage, text, deep)).toMatchObject([{ rule: 'scene-kit-user', path: stage, line: 1 }]);
	});

	it('배선도 두 공개 진입점으로만 scene-kit 에 닿는다', () => {
		for (const path of ['src/apps/builder/main.ts', 'src/routes/decks/+page.server.ts', 'src/hooks.server.ts']) {
			expect(at(path, `import { defineScene } from '${KIT}/core';\nexport const d = defineScene;`)).toEqual([]);
			expect(at(path, `import type { Scene } from '${KIT}';\nexport type S = Scene;`)).toEqual([]);
			// src/ 에서 그 파일까지의 깊이만큼 올라간다
			const depth = path.split('/').length - 2;
			const up = depth === 0 ? '.' : Array.from({ length: depth }, () => '..').join('/');
			const deep = `import { defineScene } from '${up}/scene-kit/define.ts';\nexport const d = defineScene;`;
			expect(at(path, deep)).toMatchObject([{ rule: 'scene-kit-user', path, line: 1 }]);
		}
	});

	it('한 파일을 거쳐 진입점과 안쪽 파일에 함께 닿으면 안쪽 파일을 놓치지 않는다', () => {
		const relay = {
			'src/platform/kit.server.ts': [
				`export { defineScene } from '${KIT}/core';`,
				"export type { Scene } from '../scene-kit/contract.ts';"
			].join('\n')
		};
		const stage = 'src/slices/stage/scan.server.ts';
		const text = "import { defineScene } from '../../platform/kit.server.ts';\nexport const d = defineScene;";
		expect(at(stage, text, relay)).toMatchObject([
			{ rule: 'scene-kit-user', path: stage, line: 1, message: expect.stringContaining('src/scene-kit/contract.ts') }
		]);
	});
});

describe('작업 공간 패키지의 exports 풀이', () => {
	const from = 'src/apps/player/main.ts';
	/** 그 exports 로 적은 이름이 풀리는 대상. 리포 파일이면 그 경로, 아니면 null 이다. */
	const resolved = (exports: unknown, spec: string, extra: Record<string, string> = {}): string | null => {
		const files = [...sceneKit(extra, exports), { path: from, text: `import '${spec}';` }];
		const target = analyze(files).edges(from)[0]?.target;
		return target?.kind === 'repo' ? target.path : null;
	};
	const other = { 'src/scene-kit/other.ts': 'export {};', 'src/scene-kit/core.d.ts': 'export {};' };

	it('열쇠 . 와 ./core 는 적힌 차례와 무관하게 제 대상으로 풀린다', () => {
		for (const exports of [TWO_FACES, { './core': './core.ts', '.': './index.ts' }]) {
			expect(resolved(exports, KIT)).toBe('src/scene-kit/index.ts');
			expect(resolved(exports, `${KIT}/core`)).toBe('src/scene-kit/core.ts');
			// 내주지 않은 하위 경로는 파일이 있어도 풀리지 않는다
			expect(resolved(exports, `${KIT}/define.ts`)).toBeNull();
			expect(resolved(exports, `${KIT}/define`)).toBeNull();
		}
	});

	it('조건은 고정한 우선순위가 아니라 적힌 차례로 고른다', () => {
		// default 가 먼저 적혀 있으면 뒤의 import 는 보지 않는다
		expect(resolved({ '.': { default: './index.ts', import: './other.ts' } }, KIT, other)).toBe('src/scene-kit/index.ts');
		expect(resolved({ '.': { import: './other.ts', default: './index.ts' } }, KIT, other)).toBe('src/scene-kit/other.ts');
		// 안쪽 조건에 맞는 것이 없으면 바깥의 다음 조건으로 넘어간다
		expect(resolved({ '.': { import: { worker: './other.ts' }, default: './index.ts' } }, KIT, other)).toBe(
			'src/scene-kit/index.ts'
		);
	});

	it('types 조건은 TypeScript 만 쓴다. TypeScript 가 다른 파일을 보면 풀지 못한 것으로 둔다', () => {
		const split = { '.': './index.ts', './core': { types: './core.d.ts', default: './core.ts' } };
		const files = [...sceneKit(other, split), { path: from, text: `import '${KIT}/core';` }];
		expect(analyze(files).edges(from)[0]?.target).toMatchObject({
			kind: 'unresolved',
			reason: expect.stringContaining('TypeScript')
		});
		expect(RULES['unresolved-import'](files)).toMatchObject([{ path: from, line: 1 }]);
		// types 가 실행 때와 같은 파일을 가리키면 푼다
		const same = { '.': './index.ts', './core': { types: './core.ts', default: './core.ts' } };
		expect(resolved(same, `${KIT}/core`, other)).toBe('src/scene-kit/core.ts');
	});

	it('require 로 부르면 TypeScript 가 require 조건에서 보는 대상까지 같아야 푼다', () => {
		const main = 'src/apps/player/main.js';
		const call = { path: main, text: `export const kit = require('${KIT}/core');` };
		const target = (exports: unknown) => analyze([...sceneKit({}, exports), call]).edges(main)[0]?.target;
		// 실행 때는 어느 조건에서나 core.ts 이지만, TypeScript 는 require 안의 types 를 본다
		const split = { '.': './index.ts', './core': { require: { types: './index.ts', default: './core.ts' }, default: './core.ts' } };
		expect(target(split)).toMatchObject({ kind: 'unresolved', reason: expect.stringContaining('TypeScript') });
		expect(RULES['unresolved-import']([...sceneKit({}, split), call])).toMatchObject([{ path: main, line: 1 }]);
		// import 로 부르면 TypeScript 도 require 안의 types 를 보지 않는다
		expect(resolved(split, `${KIT}/core`)).toBe('src/scene-kit/core.ts');
		// require 안의 types 가 실행 때와 같은 파일이면 푼다
		const same = { '.': './index.ts', './core': { require: { types: './core.ts', default: './core.ts' }, default: './core.ts' } };
		expect(target(same)).toEqual({ kind: 'repo', path: 'src/scene-kit/core.ts' });
	});

	it('켜지지 않는 조건만 있는 대상은 풀리지 않는다', () => {
		expect(resolved({ '.': { worker: './index.ts' } }, KIT)).toBeNull();
		expect(resolved({ '.': { require: './index.ts' } }, KIT)).toBeNull();
		expect(resolved({ '.': { types: './index.ts' } }, KIT)).toBeNull();
	});

	it('실행 환경에 따라 대상이 달라지면 풀지 못한 것으로 둔다', () => {
		const exports = { '.': { browser: './other.ts', default: './index.ts' } };
		const files = [...sceneKit(other, exports), { path: from, text: `import '${KIT}';` }];
		expect(analyze(files).edges(from)[0]?.target).toMatchObject({ kind: 'unresolved' });
		expect(RULES['unresolved-import'](files)).toMatchObject([{ path: from, line: 1 }]);
		// 모든 환경에서 같은 대상이면 푼다
		expect(resolved({ '.': { browser: './index.ts', node: './index.ts', default: './index.ts' } }, KIT)).toBe(
			'src/scene-kit/index.ts'
		);
	});

	it('패턴은 적힌 차례가 아니라 더 긴 앞부분이 먼저 맞고, null 은 내주지 않는다는 뜻이다', () => {
		const inner = { 'src/scene-kit/internal/secret.ts': 'export {};', 'src/scene-kit/b/x.ts': 'export {};' };
		for (const exports of [
			{ '.': './index.ts', './*': './*.ts', './internal/*': null },
			{ './internal/*': null, './*': './*.ts', '.': './index.ts' }
		]) {
			expect(resolved(exports, `${KIT}/core`, inner)).toBe('src/scene-kit/core.ts');
			expect(resolved(exports, `${KIT}/internal/secret`, inner)).toBeNull();
		}
		for (const exports of [
			{ './*': './internal/*.ts', './deep/*': './b/*.ts' },
			{ './deep/*': './b/*.ts', './*': './internal/*.ts' }
		]) {
			expect(resolved(exports, `${KIT}/deep/x`, inner)).toBe('src/scene-kit/b/x.ts');
			expect(resolved(exports, `${KIT}/secret`, inner)).toBe('src/scene-kit/internal/secret.ts');
		}
		// 글자 그대로의 열쇠는 패턴보다 먼저다
		expect(resolved({ './*': './internal/*.ts', './core': './core.ts' }, `${KIT}/core`, inner)).toBe('src/scene-kit/core.ts');
	});

	it('열쇠 없이 적은 exports 는 뿌리만 내준다. 배열은 풀리는 첫 대상을 고른다', () => {
		expect(resolved('./index.ts', KIT)).toBe('src/scene-kit/index.ts');
		expect(resolved('./index.ts', `${KIT}/core`)).toBeNull();
		expect(resolved({ import: './index.ts' }, KIT)).toBe('src/scene-kit/index.ts');
		expect(resolved({ import: './index.ts' }, `${KIT}/core`)).toBeNull();
		expect(resolved({ '.': [{ worker: './core.ts' }, './index.ts'] }, KIT)).toBe('src/scene-kit/index.ts');
		// ./ 로 시작하지 않는 대상은 패키지 밖을 가리킬 수 있어 받지 않는다
		expect(resolved({ '.': '../platform/index.ts' }, KIT, { 'src/platform/index.ts': 'export {};' })).toBeNull();
		expect(resolved({ '.': 'index.ts' }, KIT)).toBeNull();
	});
});

// ---------- 검사가 본 것과 실행 때 부르는 것이 갈리는 자리 ----------

describe('# 별칭(package.json 의 imports)', () => {
	const from = 'src/slices/playback/state.client.ts';
	const ok = 'src/slices/playback/ok.client.ts';
	const index = 'src/scene-kit/index.ts';
	const tree = (imports: unknown, text = "import '#k';", extra: Record<string, string> = {}) => [
		{ path: 'package.json', text: JSON.stringify({ name: 'fixture', type: 'module', imports }) },
		{ path: from, text },
		{ path: ok, text: 'export {};' },
		{ path: index, text: "export { tick } from 'svelte';" },
		...Object.entries(extra).map(([path, body]) => ({ path, text: body }))
	];
	const target = (files: { path: string; text: string }[]) => analyze(files).edges(from)[0]?.target;

	it('어느 조건에서나, TypeScript 가 보기에도 같은 파일이면 그 파일로 푼다', () => {
		expect(target(tree({ '#k': `./${ok}` }))).toEqual({ kind: 'repo', path: ok });
		expect(target(tree({ '#k': { node: `./${ok}`, default: `./${ok}` } }))).toEqual({ kind: 'repo', path: ok });
		expect(target(tree({ '#k/*': './src/slices/playback/*' }, "import '#k/ok.client.ts';"))).toEqual({
			kind: 'repo',
			path: ok
		});
	});

	it.each([
		['Node 만 다른 대상을 고른다', { '#k': { node: `./${index}`, default: `./${ok}` } }],
		['브라우저 번들만 다른 대상을 고른다', { '#k': { browser: `./${index}`, default: `./${ok}` } }],
		['TypeScript 만 다른 대상을 본다', { '#k': { types: `./${ok}`, default: `./${index}` } }]
	])('조건에 따라 대상이 갈리면 풀지 않는다: %s', (_, imports) => {
		const files = tree(imports);
		expect(target(files)).toMatchObject({ kind: 'unresolved' });
		expect(RULES['unresolved-import'](files)).toMatchObject([{ rule: 'unresolved-import', path: from, line: 1 }]);
		// 풀리지 않은 간선은 다른 규칙이 따라가지 못한다. 실패는 unresolved-import 가 낸다
		expect(RULES['scene-kit-user'](files)).toEqual([]);
	});

	it('.js 로 적은 대상 옆에 같은 이름의 .ts 가 있으면 TypeScript 는 .ts 를 본다. 풀지 않는다', () => {
		const files = tree({ '#k': './src/slices/playback/ok.client.js' }, "import '#k';", {
			'src/slices/playback/ok.client.js': "import 'svelte';"
		});
		expect(target(files)).toMatchObject({ kind: 'unresolved' });
	});

	it('require 로 부르면 require 조건까지 같은 대상이어야 푼다', () => {
		const imports = { '#k': { require: `./${index}`, default: `./${ok}` } };
		expect(target(tree(imports))).toEqual({ kind: 'repo', path: ok });
		expect(target(tree(imports, "export const k = require('#k');"))).toMatchObject({ kind: 'unresolved' });
	});

	it('require 로 부르면 TypeScript 가 require 조건에서 보는 대상까지 같아야 푼다', () => {
		const call = "export const k = require('#k');";
		// 실행 때는 어느 조건에서나 ok 이지만, TypeScript 는 require 안의 types 를 본다
		const split = { '#k': { require: { types: `./${index}`, default: `./${ok}` }, default: `./${ok}` } };
		expect(target(tree(split, call))).toMatchObject({ kind: 'unresolved', reason: expect.stringContaining('TypeScript') });
		expect(target(tree(split))).toEqual({ kind: 'repo', path: ok });
		const same = { '#k': { require: { types: `./${ok}`, default: `./${ok}` }, default: `./${ok}` } };
		expect(target(tree(same, call))).toEqual({ kind: 'repo', path: ok });
	});

	it('가장 가까운 package.json 의 imports 만 본다. 거기에 없으면 위로 올라가지 않는다', () => {
		const files = tree({ '#k': `./${ok}` }, "import '#k';", { 'src/slices/package.json': '{ "type": "module" }' });
		expect(target(files)).toMatchObject({ kind: 'unresolved' });
	});

	it('.svelte 로 가는 별칭은 TypeScript 가 풀지 못해도 실행 때의 대상으로 푼다', () => {
		const view = 'src/hub-ui/View.svelte';
		const files = tree({ '#view': `./${view}` }, "import View from '#view';\nexport const v = View;", {
			[view]: '<p>view</p>'
		});
		expect(target(files)).toEqual({ kind: 'repo', path: view });
		expect(RULES['engine-no-svelte'](files)).toMatchObject([{ rule: 'engine-no-svelte', path: from, line: 1 }]);
	});

	it('다른 패키지를 가리키는 별칭과 틀린 꼴의 대상은 풀지 않는다', () => {
		for (const to of ['valibot', '../outside.ts', `././${ok}`, `./src/../${ok}`]) {
			expect(target(tree({ '#k': to })), to).toMatchObject({ kind: 'unresolved' });
		}
	});
});

describe('작업 공간 패키지의 exports: Node 와 다르게 풀 수 있는 꼴', () => {
	const from = 'src/slices/stage/mount.client.ts';
	const found = (exports: unknown, text = `import '${KIT}';`, path = from) => {
		const files = [...sceneKit({}, exports), { path, text }];
		return { target: analyze(files).edges(path)[0]?.target, violations: RULES['unresolved-import'](files) };
	};

	it.each([
		['배열의 틀린 첫 대상', ['././core.ts', './index.ts']],
		['. 마디가 든 대상', '././core.ts'],
		['.. 마디가 든 대상', './lib/../core.ts'],
		['node_modules 마디가 든 대상', './node_modules/core.ts'],
		['퍼센트 부호화가 든 대상', './%63ore.ts'],
		['빈 배열 뒤의 default', { import: [], default: './core.ts' }],
		['숫자 꼴 열쇠', { '0': './index.ts', default: './core.ts' }],
		['하위 경로 열쇠와 조건 열쇠를 섞음', { '.': './index.ts', default: './core.ts' }]
	])('%s 은 풀지 않고 unresolved-import 로 드러낸다', (_, exports) => {
		const { target, violations } = found(exports);
		expect(target).toMatchObject({ kind: 'unresolved' });
		expect(violations).toMatchObject([{ rule: 'unresolved-import', path: from, line: 1 }]);
	});

	it('require 로 부른 것은 require 조건의 대상이 import 조건의 대상과 같을 때만 푼다', () => {
		const exports = { require: './index.ts', default: './core.ts' };
		expect(found(exports).target).toEqual({ kind: 'repo', path: 'src/scene-kit/core.ts' });
		const bridge = 'src/platform/bridge.ts';
		expect(found(exports, `export const kit = require('${KIT}');`, bridge).target).toMatchObject({ kind: 'unresolved' });
		// 조건이 갈리지 않으면 require 로 불러도 풀린다
		expect(found(TWO_FACES, `export const kit = require('${KIT}');`, bridge).target).toEqual({
			kind: 'repo',
			path: 'src/scene-kit/index.ts'
		});
	});

	it('exports 를 null 로 적은 패키지는 풀지 않는다', () => {
		expect(found(null).target).toMatchObject({ kind: 'unresolved' });
	});
});

describe('검사하는 나무 안의 심볼릭 링크', () => {
	const rule = RULES['unresolved-import'];
	const from = 'src/slices/playback/state.server.ts';
	const link = 'src/platform/kit.ts';

	it('링크는 가리키는 곳이 어디든 그 자체가 위반이다. 검사는 링크의 경로를 보고 실행은 진짜 파일을 부른다', () => {
		const files = [
			...sceneKit(),
			{ path: from, text: "import '../../platform/kit.ts';" },
			{ path: link, text: '', link: '../scene-kit/core.ts' }
		];
		expect(rule(files)).toMatchObject([
			{ rule: 'unresolved-import', path: link, line: 1, message: expect.stringContaining('../scene-kit/core.ts') }
		]);
		// 링크를 import하지 않아도 걸린다
		expect(rule(files.filter((file) => file.path !== from))).toMatchObject([{ path: link, line: 1 }]);
	});

	it('코드가 아닌 파일과 폴더로 가는 링크도 걸린다', () => {
		const files = [
			{ path: 'src/assets/logo.svg', text: '', link: '../../outside/logo.svg' },
			{ path: 'src/slices/shared', text: '', link: '../scene-kit' }
		];
		expect(rule(files).map((v) => v.path)).toEqual(['src/assets/logo.svg', 'src/slices/shared']);
	});

	it('링크가 아닌 파일은 걸리지 않는다', () => {
		expect(rule([...sceneKit(), { path: 'src/platform/kit.ts', text: 'export {};' }])).toEqual([]);
	});
});

describe('세 줄 슬래시 참조', () => {
	const engine = 'src/slices/timeline/stops.server.ts';

	it.each([
		['types 로 적은 svelte', '/// <reference types="svelte" />\nexport {};', {}],
		['types 로 적은 scene-kit 전체 면', `/// <reference types="${KIT}" />\nexport {};`, {}],
		[
			'path 로 적은 룬 파일',
			'/// <reference path="../../platform/runes.svelte.ts" />\nexport {};',
			{ 'src/platform/runes.svelte.ts': 'export const count = 0;' }
		],
		[
			'path 로 적은 파일을 거친 svelte',
			'/// <reference path="../../platform/clock.d.ts" />\nexport {};',
			{ 'src/platform/clock.d.ts': "export type { Readable } from 'svelte/store';" }
		]
	])('엔진 슬라이스의 참조도 import 길로 센다: %s', (_, text, extra) => {
		const files = [...sceneKit(extra), { path: engine, text }];
		expect(RULES['engine-no-svelte'](files)).toMatchObject([{ rule: 'engine-no-svelte', path: engine, line: 1 }]);
	});

	it('scene-kit 으로 가는 참조는 scene-kit-user 가 본다', () => {
		const text = '/// <reference path="../../scene-kit/core.ts" />\nexport {};';
		const files = [...sceneKit(), { path: 'src/slices/playback/state.client.ts', text }];
		expect(RULES['scene-kit-user'](files)).toMatchObject([{ rule: 'scene-kit-user', line: 1 }]);
	});

	it('svelte 가 아닌 타입 패키지와 lib 참조는 걸리지 않고, 없는 대상은 unresolved-import 다', () => {
		const fine = [{ path: engine, text: '/// <reference types="node" />\n/// <reference lib="dom" />\nexport {};' }];
		expect(RULES['engine-no-svelte'](fine)).toEqual([]);
		expect(RULES['unresolved-import'](fine)).toEqual([]);
		const missing = [
			{ path: engine, text: '/// <reference types="no-such-types-package" />\n/// <reference path="./none.d.ts" />\nexport {};' }
		];
		expect(RULES['unresolved-import'](missing).map((v) => v.line)).toEqual([1, 2]);
	});
});

describe('이름만으로 풀 수 없는 패키지 지정자', () => {
	const from = 'src/slices/timeline/stops.server.ts';
	const rule = RULES['unresolved-import'];

	it.each(["import 'Svelte';", "import 'Svelte/store';", "import '@presentation-hub/Scene-kit';"])(
		'패키지 이름에 대문자가 있으면 풀지 않는다: %s',
		(text) => {
			const files = [...sceneKit(), { path: from, text }];
			expect(analyze(files).edges(from)[0]?.target).toMatchObject({ kind: 'unresolved' });
			expect(rule(files)).toMatchObject([{ rule: 'unresolved-import', path: from, line: 1 }]);
		}
	);

	it.each([
		['줄 끝 주석', "packages:\n  - 'src/scene-kit' # workspace\n"],
		['한 줄 목록', "packages: ['src/scene-kit']\n"],
		['목록에 없음', "packages:\n  - 'src/other'\n"]
	])('작업 공간 목록에서 찾지 못한 작업 공간 이름은 바깥 패키지로 보지 않는다: %s', (_, yaml) => {
		const files = [...sceneKit({ 'pnpm-workspace.yaml': yaml }), { path: from, text: `import '${KIT}/core';` }];
		expect(analyze(files).edges(from)[0]?.target).toMatchObject({ kind: 'unresolved' });
		expect(rule(files)).toMatchObject([{ rule: 'unresolved-import', path: from, line: 1 }]);
	});
});

describe('CommonJS 파일', () => {
	const rule = RULES['unresolved-import'];

	it.each(['src/platform/bridge.cjs', 'src/platform/bridge.cts', 'src/apps/player/held.cjs'])(
		'src/ 아래의 %s 는 그 자체가 위반이다',
		(path) => {
			expect(rule([{ path, text: 'module.exports = {};' }])).toMatchObject([{ rule: 'unresolved-import', path, line: 1 }]);
		}
	);

	it('require 를 이름을 바꿔 부르는 길도 그 파일이 걸려 드러난다', () => {
		const path = 'src/platform/bridge.cjs';
		for (const text of ["const {require:r}=module; r.call(module,'svelte');", "module[('require')]('svelte');"]) {
			expect(rule([{ path, text }]).some((v) => v.path === path && v.line === 1), text).toBe(true);
		}
	});

	it('.mjs·.mts·.js·.ts 는 걸리지 않는다', () => {
		const files = ['mjs', 'mts', 'js', 'ts'].map((ext) => ({ path: `src/platform/bridge.${ext}`, text: 'export {};' }));
		expect(rule(files)).toEqual([]);
	});
});
