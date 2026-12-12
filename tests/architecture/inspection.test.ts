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

	it.each([
		module(local) + instance('require(true);'),
		instance(local + ' require(true);'),
		module(local + ' require(true);'),
		module(local) + '{require(true)}'
	])('자기 선언과 모듈에서 가져온 이름은 지역 호출이다 %s', (text) => {
		expect(RULES['unresolved-import']([{ path: component, text }])).toEqual([]);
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
