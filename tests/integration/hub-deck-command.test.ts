/** 빌드한 hub deck segment·history·restore가 실제 작업 사본의 덱 파일을 읽고 바꾼다. */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyEdit, copySegments, type EditJson } from '../../src/slices/deck-editing/edit.client.ts';
import { placeClip } from '../../src/slices/deck-editing/editor-clipboard.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from '../../src/slices/deck-editing/format.wire.ts';
import type { SceneMetaListJson } from '../../src/slices/deck-editing/ports.ts';
import { receive, type Place } from '../../src/slices/deck-editing/segment-send.client.ts';
import { deckCommands, put, runHub } from '../helpers/deck-commands.ts';

const scenes: SceneMetaListJson = { scenes: [{
	id: 'map', version: 1, name: '지도', kind: 'slide', fields: { label: { kind: 'text', label: '지명', description: null } },
	anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
}] };
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { label: id }, beats: [], ...more });
const deckOf = (id: string, segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const talk = deckOf('talk', [row('a'), row('b', { part: 'p' }), row('c', { part: 'p' }), row('d')]);
const other = deckOf('other', [row('x'), row('y')], { canvas: { w: 1280, h: 800 } });
const file = (id: string) => `decks/${id}/deck.json`;
const seed = { [file('talk')]: formatDeck(talk), [file('other')]: formatDeck(other) };
const fresh = (stdout: string) => /새 id (.+)$/m.exec(stdout)?.[1]?.split(', ') ?? [];

/** 명령이 만든 id로 편집기의 연산을 되풀이한다. 새 id를 뺀 모든 바이트가 편집기에서 나온다. */
function replay(result: DeckJson, ids: string[]) {
	const parts = [...new Set(result.segments.flatMap(({ id, part }) => ids.includes(id) && part !== undefined ? [part] : []))];
	const names = [...parts, ...ids];
	return () => names.shift() ?? '';
}
function edited(deck: DeckJson, op: EditJson) {
	const done = applyEdit(deck, op, scenes);
	if (!done.ok) throw new Error(JSON.stringify(done.errors));
	return formatDeck(done.deck);
}
function clipOf(deck: DeckJson, ids: string[]) {
	const copied = copySegments(deck, ids);
	if (!copied.ok) throw new Error('복사');
	return copied.clip;
}
function received(ids: string[], place: Place, redraw: boolean, result: DeckJson, made: string[]) {
	const done = receive({ deck: other, tag: '' }, clipOf(talk, ids), { place, redraw, freshId: replay(result, made) }, scenes);
	if (!done.ok) throw new Error(done.message);
	return formatDeck(done.deck);
}

async function setup(files: Record<string, string | Uint8Array> = seed) {
	const work = await deckCommands(files);
	const read = (id: string) => readFile(join(work.root, file(id)), 'utf8');
	return { ...work, read, segment: (...args: string[]) => work.hub('deck', 'segment', ...args) };
}

describe('hub deck segment', () => {
	it('복제·지우기·옮기기·복사의 결과가 편집기의 같은 연산과 바이트까지 같다', async () => {
		const { segment, read, root, calls } = await setup();
		const reset = () => put(root, seed);
		const dup = await segment('dup', 'talk', 'c', 'b');
		expect(dup).toMatchObject({ code: 0, stderr: '' });
		expect(calls).toEqual(['status', 'scenes']);
		const text = await read('talk');
		const ids = fresh(dup.stdout);
		expect(ids).toHaveLength(2);
		expect(dup.stdout).toBe(`talk · 구간 2개 복제 · 새 id ${ids.join(', ')}\n`);
		expect(text).toBe(edited(talk, placeClip(talk, clipOf(talk, ['b', 'c']), 3, replay(JSON.parse(text), ids))));

		await reset();
		expect(await segment('rm', 'talk', 'b')).toEqual({
			code: 0, stderr: '', stdout: 'talk · 구간 1개 지움\ntalk · 이어진 구간 2개 가운데 일부입니다.\n'
		});
		expect(await read('talk')).toBe(edited(talk, { kind: 'remove', ids: ['b'] }));

		await reset();
		expect(await segment('mv', 'talk', 'd', 'a', '--after', 'b')).toEqual({ code: 0, stderr: '', stdout: 'talk · 구간 2개 옮김\n' });
		expect(await read('talk')).toBe(edited(talk, { kind: 'move', ids: ['a', 'd'], index: 1 }));

		for (const fit of ['keep', 'redraw']) {
			await reset();
			const cp = await segment('cp', 'talk', 'a', '--to', 'other', '--fit', fit);
			expect(cp.code).toBe(0);
			const copied = await read('other');
			expect(copied).toBe(received(['a'], 'last', fit === 'redraw', JSON.parse(copied), fresh(cp.stdout)));
			expect(await read('talk')).toBe(seed[file('talk')]);

			await reset();
			const mv = await segment('mv', 'talk', 'b', 'c', '--to', 'other', '--after', 'x', '--fit', fit);
			const made = fresh(mv.stdout);
			expect(mv).toMatchObject({ code: 0, stdout: `other · 구간 2개 넣음 · 새 id ${made.join(', ')}\ntalk · 구간 2개 뺌\n` });
			const moved = await read('other');
			expect(moved).toBe(received(['b', 'c'], { after: 'x' }, fit === 'redraw', JSON.parse(moved), made));
			expect(await read('talk')).toBe(edited(talk, { kind: 'remove', ids: ['b', 'c'] }));
		}

		await reset();
		expect(await segment('mv', 'talk', 'd', '--last')).toEqual({ code: 0, stderr: '', stdout: 'talk · 구간이 이미 그 자리에 있습니다.\n' });
		// 커밋하지 않은 편집 위에서도 고친다.
		await put(root, { [file('talk')]: formatDeck({ ...talk, title: '저장 전' }) });
		expect((await segment('rm', 'talk', 'a')).code).toBe(0);
		expect(JSON.parse(await read('talk')).title).toBe('저장 전');
	}, 60_000);

	it('원본을 쓰지 못하면 구간이 두 덱에 남고 빼는 명령을 알린다', async () => {
		const { segment, read, root } = await setup();
		await chmod(join(root, 'decks/talk'), 0o555);
		const done = await segment('mv', 'talk', 'c', 'a', '--to', 'other', '--last').finally(() => chmod(join(root, 'decks/talk'), 0o755));
		expect(done.code).toBe(1);
		expect(done.stdout).toMatch(/^other · 구간 2개 넣음 · 새 id /);
		expect(done.stderr).toContain('구간이 두 덱에 남았습니다. 원본에서 빼려면 hub deck segment rm talk c a 명령을 실행하세요.');
		expect(await read('talk')).toBe(seed[file('talk')]);
		expect(JSON.parse(await read('other')).segments.map(({ props }: SegmentJson) => props.label)).toEqual(['x', 'y', 'a', 'c']);
	});

	it('확인하는 동안 커밋이 달라졌으면 쓰지 않고 다시 실행하라고 한다', async () => {
		const { segment, read, answer, trial } = await setup();
		answer.before = async () => trial('commit', '-q', '--allow-empty', '-m', 'autosave');
		const late = await segment('dup', 'talk', 'a');
		expect(late).toEqual({ code: 1, stdout: '', stderr: 'hub: 그사이 작업 사본이 저장되어 커밋이 달라졌습니다. 같은 명령을 다시 실행하세요.\n' });
		expect(await read('talk')).toBe(seed[file('talk')]);
	});

	it('허브가 맡은 실험, 라이브, 따라잡는 중, 잘못된 덱에서는 쓰지 않는다', async () => {
		const { segment, read, answer, live, origin, root } = await setup();
		for (const { ready, message } of [
			{ ready: { owner: 'hub' }, message: 'hub try로 실험을 먼저 이어받으세요.' },
			{ ready: { active: true }, message: '따라잡기 중입니다.' },
			{ ready: { mediaPending: true }, message: 'hub media add' }
		]) {
			answer.ready = ready;
			expect(await segment('dup', 'talk', 'a')).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining(message) });
		}
		answer.ready = {};
		expect(await runHub(['deck', 'segment', 'dup', 'talk', 'a'], live, origin)).toMatchObject({
			code: 1, stderr: 'hub: hub try로 받은 실험 작업 사본에서 실행하세요.\n'
		});
		answer.scenes = { scenes: [] };
		expect((await segment('dup', 'talk', 'a')).stderr).toContain('저장하지 않은 장면이 있으면 hub save를 먼저 실행하세요.');
		answer.scenes = {};
		expect((await segment('cp', 'talk', 'a', '--to', 'gone')).stderr).toBe('hub: decks/gone/deck.json이 없습니다. 덱 id를 확인하세요.\n');
		expect((await segment('rm', 'talk', 'a', 'b', 'c', 'd')).stderr).toContain('마지막 구간은 지울 수 없습니다');
		expect(await read('talk')).toBe(seed[file('talk')]);
		await writeFile(join(root, file('talk')), '{');
		expect((await segment('rm', 'talk', 'a')).stderr).toContain('hub deck check talk');
		expect(await read('talk')).toBe('{');
	}, 60_000);

	it('쓰는 법이 틀리면 서버에 묻지 않고 2로 끝난다', async () => {
		const { segment, hub, calls } = await setup();
		for (const args of [
			[], ['dup'], ['dup', 'talk'], ['dup', '../x', 'a'], ['dup', 'talk', ''], ['swap', 'talk', 'a'], ['dup', 'talk', 'a', '--to', 'other'],
			['rm', 'talk', 'a', '--last'], ['mv', 'talk', 'a'], ['mv', 'talk', 'a', '--first', '--last'], ['mv', 'talk', 'a', '--last', '--fit', 'keep'],
			['mv', 'talk', 'a', '--after', 'b', '--after', 'c'], ['cp', 'talk', 'a'], ['cp', 'talk', 'a', '--to', 'other', '--fit', 'crop'],
			['cp', 'talk', 'a', '--to', 'other', '--wide']
		]) {
			const wrong = await segment(...args);
			expect(wrong, args.join(' ')).toMatchObject({ code: 2, stdout: '' });
			expect(wrong.stderr).toContain('사용법: hub deck segment dup <덱> <구간 id...>');
		}
		expect(await segment('--help')).toMatchObject({ code: 0, stderr: '', stdout: expect.stringContaining('--fit keep|redraw') });
		expect(calls).toEqual([]);
		// 서버 주소를 명령 앞에 적는 꼴도 받는다.
		expect((await hub('--server', 'http://127.0.0.1:1', 'deck', 'segment', 'dup', 'talk', 'a')).stderr).toContain('허브에 연결하지 못했습니다');
	}, 60_000);
});
