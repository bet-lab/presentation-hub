/** 세대마다 바뀌는 서명에 붙인 이름. 그림이 같은 코드는 이름을 잇고, 그림이 달라질 수 있는 코드는 새 이름을 받는다. */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawingSignaturesJson, RenderSignatures } from '../../src/slices/stage-build/generation.values.ts';
import { PICTURE_CODES, pictureCodes } from '../../src/slices/stage-build/picture-codes.server.ts';

let cache: string;
beforeEach(async () => { cache = await mkdtemp(join(tmpdir(), 'ph-picture-codes-')); });
afterEach(() => rm(cache, { recursive: true, force: true }));

/** 이름마다 하나씩인 서명 */
const sig = (name: string) => Buffer.from(name).toString('hex').padEnd(64, '0').slice(0, 64);
/** 묶은 파일의 서명. scenes 는 장면마다의 묶음 이름이다 */
const bundles = (scenes: Record<string, string>, extra: Partial<RenderSignatures> = {}): RenderSignatures =>
	({ player: sig('player'), bake: sig('bake'), themes: [], scenes: Object.entries(scenes).map(([id, name]) => [id, sig(name)]), ...extra });
/** 묶기 전 모듈의 서명 */
const modules = (scenes: Record<string, string>, player = 'player-source'): DrawingSignaturesJson =>
	({ player: sig(player), scenes: Object.entries(scenes).map(([id, name]) => [id, sig(name)]) });
/** 장면마다의 이름 */
const scenesOf = (...args: [RenderSignatures, DrawingSignaturesJson?]) => Object.fromEntries(pictureCodes(cache, ...args).scenes);

describe('pictureCodes', () => {
	it('처음 보는 묶음은 그 묶음의 서명이 이름이라, 앞에서 찍어 둔 그림을 그대로 쓴다', () => {
		expect(pictureCodes(cache, bundles({ a: 'a1' }), modules({ a: 'A' }))).toEqual({ player: sig('player'), scenes: [['a', sig('a1')]] });
		expect(scenesOf(bundles({ b: 'b1' }))).toEqual({ b: sig('b1') });
	});

	it('묶음이 달라져도 모듈이 같으면 이름을 잇고, 모듈까지 달라진 장면만 새 이름을 받는다', () => {
		const first = pictureCodes(cache, bundles({ a: 'a1', b: 'b1' }), modules({ a: 'A', b: 'B' }));
		const next = pictureCodes(cache, bundles({ a: 'a2', b: 'b2', c: 'c2' }, { player: sig('player2') }), modules({ a: 'A', b: 'B edited', c: 'C' }));
		expect(next).toEqual({ player: first.player, scenes: [['a', sig('a1')], ['b', sig('b2')], ['c', sig('c2')]] });
	});

	it('이은 이름은 모듈의 서명이 없는 세대와 다음 세대에서도 이어진다', () => {
		scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }));
		scenesOf(bundles({ a: 'a2' }), modules({ a: 'A' }));
		// 캐시에서 꺼낸 세대에는 모듈의 서명이 없다
		expect(scenesOf(bundles({ a: 'a2' }))).toEqual({ a: sig('a1') });
		expect(scenesOf(bundles({ a: 'a3' }), modules({ a: 'A' }))).toEqual({ a: sig('a1') });
	});

	it('모듈의 서명 없이 이름을 받은 묶음도 다시 묶을 때 모듈의 서명을 배운다', () => {
		scenesOf(bundles({ a: 'a1' }));
		scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }));
		expect(scenesOf(bundles({ a: 'a2' }), modules({ a: 'A' }))).toEqual({ a: sig('a1') });
	});

	it('고친 장면을 되돌리면 앞의 이름으로 돌아간다', () => {
		scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }));
		expect(scenesOf(bundles({ a: 'a2' }), modules({ a: 'A edited' }))).toEqual({ a: sig('a2') });
		expect(scenesOf(bundles({ a: 'a3' }), modules({ a: 'A' }))).toEqual({ a: sig('a1') });
	});

	it('굽기 코드가 달라지면 모듈이 같아도 이름을 잇지 않는다. 묶는 도구가 다르면 같은 모듈에서 다른 그림이 나온다', () => {
		scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }));
		expect(scenesOf(bundles({ a: 'a2' }, { bake: sig('bake2') }), modules({ a: 'A' }))).toEqual({ a: sig('a2') });
		// 묶은 바이트까지 같으면 도구가 무엇이든 같은 그림이다
		expect(scenesOf(bundles({ a: 'a1' }, { bake: sig('bake3') }), modules({ a: 'A' }))).toEqual({ a: sig('a1') });
	});

	it('모듈의 서명을 만들지 못한 장면은 묶음으로만 정한다', () => {
		scenesOf(bundles({ a: 'a1', b: 'b1' }), modules({ a: 'A' }));
		expect(scenesOf(bundles({ a: 'a2', b: 'b2' }), modules({ a: 'A' }))).toEqual({ a: sig('a1'), b: sig('b2') });
	});

	it('모듈의 서명과 글자가 같은 묶음의 서명을 섞지 않는다', () => {
		scenesOf(bundles({ a: 'a1' }), modules({ a: 'same' }));
		expect(scenesOf(bundles({ b: 'same' }))).toEqual({ b: sig('same') });
	});

	it('적은 뒤에 달라진 표는 줄의 꼴이 맞아도 쓰지 않고 처음부터 다시 적는다', async () => {
		const file = join(cache, PICTURE_CODES);
		for (const change of [
			// 고친 장면의 서명이 앞 장면의 이름에 이어지면 틀린 그림이 나간다
			(text: string) => `${text}${sig('a2')} ${sig('a1')}\n`,
			(text: string) => text.slice(0, -2), (text: string) => '\n' + text, () => ''
		]) {
			scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }));
			await writeFile(file, change(await readFile(file, 'utf8')));
			expect(scenesOf(bundles({ a: 'a2' }), modules({ a: 'A2' }))).toEqual({ a: sig('a2') });
			expect(scenesOf(bundles({ a: 'a3' }), modules({ a: 'A2' }))).toEqual({ a: sig('a2') });
			await rm(file);
		}
	});

	it('표를 쓰지 못해도 이름은 주고, 쓰다 만 파일을 남기지 않는다. 캐시 폴더가 폴더가 아니어도 던지지 않는다', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await mkdir(join(cache, PICTURE_CODES));
		expect(scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }))).toEqual({ a: sig('a1') });
		expect(warn).toHaveBeenCalledOnce();
		expect(await readdir(cache)).toEqual([PICTURE_CODES]);
		await writeFile(join(cache, 'file'), '');
		expect(pictureCodes(join(cache, 'file'), bundles({ a: 'a1' })).scenes).toEqual([['a', sig('a1')]]);
		warn.mockRestore();
	});

	it('표는 최근에 쓴 것부터 8,000줄만 남긴다', async () => {
		const many = (from: number) => bundles(Object.fromEntries(Array.from({ length: 5_000 }, (_, at) => [`s${from + at}`, `x${from + at}`])));
		scenesOf(bundles({ a: 'a1', b: 'b1' }), modules({ a: 'A', b: 'B' }));
		scenesOf(many(0));
		// 다시 쓴 a 는 최근 것이 된다
		scenesOf(bundles({ a: 'a1' }), modules({ a: 'A' }));
		scenesOf(many(5_000));
		expect((await readFile(join(cache, PICTURE_CODES), 'utf8')).trimEnd().split('\n')).toHaveLength(1 + 8_000);
		expect(scenesOf(bundles({ a: 'a2', b: 'b2' }), modules({ a: 'A', b: 'B' }))).toEqual({ a: sig('a1'), b: sig('b2') });
	});
});
