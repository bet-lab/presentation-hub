/** 빌드한 hub deck segment·history·restore가 실제 작업 사본의 덱 파일을 읽고 바꾼다. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { saveNamed } from '../../src/slices/content-landing/command-history.server.ts';
import { applyEdit, copySegments, type EditJson } from '../../src/slices/deck-editing/edit.client.ts';
import { placeClip } from '../../src/slices/deck-editing/editor-clipboard.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from '../../src/slices/deck-editing/format.wire.ts';
import type { SceneMetaListJson } from '../../src/slices/deck-editing/ports.ts';
import { receive, type Place } from '../../src/slices/deck-editing/segment-send.client.ts';
import { useTakes } from '../../src/slices/deck-editing/takes.client.ts';
import { afterDeckWrite, commitAt, deckCommands, put, runHub } from '../helpers/deck-commands.ts';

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
/** 첫 구간이 버전 둘을 가진 덱. 쓰지 않는 버전의 글과 노트에 표식을 심었다 */
const kept = deckOf('talk', [row('a', { takes: [
	{ id: 'now', name: '지금', use: true },
	{ id: 'old', name: '처음 것', scene: 'map', sceneVersion: 1, seed: 2, props: { label: '남긴 글' }, beats: [{ at: 0.5 }], notes: '남긴 노트' }
] }), row('b'), row('d')]);
const file = (id: string) => `decks/${id}/deck.json`;
const seed = { [file('talk')]: formatDeck(talk), [file('other')]: formatDeck(other) };
const fresh = (stdout: string) => /새 id (.+)$/m.exec(stdout)?.[1]?.split(', ') ?? [];
const labels = (text: string) => JSON.parse(text).segments.map(({ props }: SegmentJson) => props.label);
const notOwner = '파일 편집 권한이 없습니다. hub try로 실험을 먼저 이어받으세요.';
const stale = '그사이 작업 사본이 저장되어 커밋이 달라졌습니다. 같은 명령을 다시 실행하세요.';
const back = '받는 덱에 넣은 구간은 도로 뺐습니다. 같은 명령을 다시 실행하세요.';
const left = (origin: string, ids: string, made: string) => '구간이 두 덱에 남았습니다. 이동을 다시 실행하지 말고, 두 덱의 구간을 비교해 한쪽에서 빼세요.\n' +
	`원본에서 빼기 · HUB_SERVER=${origin} hub deck segment rm talk ${ids}\n받는 덱에서 빼기 · HUB_SERVER=${origin} hub deck segment rm other ${made}\n`;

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

	it('버전이 여럿인 구간은 쓰는 버전만 나가고, 함께 지워진 버전의 수를 알린다', async () => {
		const { segment, read, root } = await setup();
		const reset = () => put(root, { ...seed, [file('talk')]: formatDeck(kept) });
		const gone = 'talk · 쓰지 않는 버전 1개가 함께 지워졌습니다.\n';

		await reset();
		expect(await segment('mv', 'talk', 'a', '--last')).toEqual({ code: 0, stderr: '', stdout: 'talk · 구간 1개 옮김\n' });
		expect(await read('talk')).toBe(formatDeck({ ...kept, segments: [kept.segments[1], kept.segments[2], kept.segments[0]] }));

		await reset();
		const dup = await segment('dup', 'talk', 'a');
		expect(dup.stdout).toBe(`talk · 구간 1개 복제 · 새 id ${fresh(dup.stdout).join('')}\n`);
		const [first, second, ...rest] = JSON.parse(await read('talk')).segments;
		expect([first, ...rest]).toEqual(JSON.parse(formatDeck(kept)).segments);
		expect(second).toEqual({ ...JSON.parse(formatDeck(talk)).segments[0], id: fresh(dup.stdout)[0] });

		await reset();
		const cp = await segment('cp', 'talk', 'a', '--to', 'other');
		expect(cp.stdout).toBe(`other · 구간 1개 넣음 · 새 id ${fresh(cp.stdout).join('')}\n`);
		expect(await read('other')).not.toMatch(/takes|남긴/);
		expect(await read('talk')).toBe(formatDeck(kept));

		await reset();
		const mv = await segment('mv', 'talk', 'a', '--to', 'other', '--last');
		expect(mv).toMatchObject({ code: 0, stderr: '', stdout: `other · 구간 1개 넣음 · 새 id ${fresh(mv.stdout).join('')}\ntalk · 구간 1개 뺌\n${gone}` });
		expect(await read('other')).not.toMatch(/takes|남긴/);

		await reset();
		expect(await segment('rm', 'talk', 'a')).toEqual({ code: 0, stderr: '', stdout: `talk · 구간 1개 지움\n${gone}` });
		expect(labels(await read('talk'))).toEqual(['b', 'd']);
	}, 60_000);

	it('원본을 쓰지 못하면 받는 덱을 도로 되돌리고, 막은 까닭을 없애면 같은 명령이 옮긴다', async () => {
		const { segment, read, root } = await setup();
		const move = () => segment('mv', 'talk', 'c', 'a', '--to', 'other', '--last');
		await chmod(join(root, 'decks/talk'), 0o555);
		const done = await move().finally(() => chmod(join(root, 'decks/talk'), 0o755));
		expect(done).toEqual({ code: 1, stdout: '', stderr: expect.stringMatching(new RegExp(`EACCES.* ${back}\\n$`)) });
		for (const id of ['talk', 'other']) expect(await read(id)).toBe(seed[file(id)]);
		expect((await move()).code).toBe(0);
		expect(labels(await read('talk'))).toEqual(['b', 'd']);
		expect(labels(await read('other'))).toEqual(['x', 'y', 'a', 'c']);
	}, 60_000);

	it('받는 덱을 쓴 뒤 원본의 그 구간을 남이 고치면 둘 다 두고, 다시 실행하면 고친 것이 옮겨 간다', async () => {
		const { segment, read, root } = await setup();
		const fixed = formatDeck({ ...talk, segments: [row('a', { props: { label: '그사이 고친 글' } }), ...talk.segments.slice(1)] });
		const restore = afterDeckWrite(join(root, file('talk')), fixed);
		const move = () => segment('mv', 'talk', 'c', 'a', '--to', 'other', '--last');
		const done = await move();
		restore();
		expect(done).toEqual({ code: 1, stdout: '', stderr: `hub: 그사이 decks/talk/deck.json이 바뀌어 고치지 않았습니다. ${back}\n` });
		expect(await read('talk')).toBe(fixed);
		expect(await read('other')).toBe(seed[file('other')]);
		expect((await move()).code).toBe(0);
		expect(labels(await read('other'))).toEqual(['x', 'y', '그사이 고친 글', 'c']);
	}, 60_000);

	it('그사이 원본에서 그 구간이 빠졌으면 받는 덱에 넣은 구간을 도로 빼지 않는다', async () => {
		const { segment, read, root, origin } = await setup();
		const rest = formatDeck({ ...talk, segments: talk.segments.slice(1) });
		const restore = afterDeckWrite(join(root, file('talk')), rest);
		const done = await segment('mv', 'talk', 'a', '--to', 'other', '--last');
		restore();
		expect(done.code).toBe(1);
		expect(done.stderr).toContain(left(origin, 'a', fresh(done.stdout).join(' ')));
		expect(await read('talk')).toBe(rest);
		expect(labels(await read('other'))).toEqual(['x', 'y', 'a']);
	}, 60_000);

	it('원본이 막힌 사이 받는 덱을 남이 고쳤으면 덮지 않고, 안내에 id의 제어 문자를 그대로 내지 않는다', async () => {
		const { segment, read, root } = await setup();
		const mark = '\u001b[31m가짜';
		await put(root, { [file('talk')]: formatDeck({ ...talk, segments: [row(mark), row('b')] }) });
		const theirs = formatDeck({ ...other, title: '그사이 편집' });
		const restore = afterDeckWrite(join(root, file('other')), theirs);
		await chmod(join(root, 'decks/talk'), 0o555);
		const done = await segment('mv', 'talk', mark, '--to', 'other', '--last').finally(() => chmod(join(root, 'decks/talk'), 0o755));
		restore();
		expect(done.code).toBe(1);
		expect(done.stderr).toContain("hub deck segment rm talk ' [31m가짜'\n");
		expect(done.stderr.replaceAll('\n', '')).not.toMatch(/\p{Cc}/u);
		expect(await read('other')).toBe(theirs);
	}, 60_000);

	it('묻는 동안 허브가 실험을 이어받으면 덱을 고치지도 되살리지도 않는다', async () => {
		const { segment, hub, read, root, answer, take, trial, first } = await setup();
		const taken = async (run: () => Promise<unknown>) => {
			answer.before = () => take('hub');
			expect(await run()).toEqual({ code: 1, stdout: '', stderr: `hub: ${notOwner}\n` });
			expect(await trial('status', '--porcelain', '-uall')).toBe('');
			answer.before = null;
			await take('files');
		};
		await taken(() => segment('dup', 'talk', 'a'));
		await taken(() => segment('mv', 'talk', 'a', '--to', 'other', '--last'));
		await put(root, { [file('talk')]: formatDeck({ ...talk, title: '뒤' }) });
		await commitAt(root, '덱 talk 저장', 60);
		await taken(() => hub('deck', 'restore', 'talk', first));
		expect(JSON.parse(await read('talk')).title).toBe('뒤');
		await rm(join(root, 'decks/talk'), { recursive: true });
		await commitAt(root, '덱 talk 삭제', 120);
		await taken(() => hub('deck', 'restore', 'talk', first));
		await expect(stat(join(root, 'decks/talk'))).rejects.toThrow('ENOENT');
	}, 120_000);

	it('받는 덱을 쓴 뒤 편집 주체가 바뀌면 두 덱을 더 쓰지 않고, 알려 준 명령이 한쪽에서만 뺀다', async () => {
		const { segment, read, origin, take, registry, shell } = await setup();
		await take('hub');
		const held = await readFile(registry, 'utf8');
		await take('files');
		const mine = await readFile(registry, 'utf8');
		const restore = afterDeckWrite(registry, held);
		const done = await segment('mv', 'talk', 'a', '--to', 'other', '--last');
		restore();
		expect(done.code).toBe(1);
		expect(done.stdout).toMatch(/^other · 구간 1개 넣음 · 새 id /);
		expect(done.stderr).toBe(`hub: ${notOwner} ${left(origin, 'a', fresh(done.stdout).join(' '))}`);
		expect(await read('talk')).toBe(seed[file('talk')]);
		expect(labels(await read('other'))).toEqual(['x', 'y', 'a']);
		// 허브는 저장하지 않은 변경이 있는 실험을 넘기지 않으므로 등록만 되돌린다.
		await writeFile(registry, mine);
		const command = /^받는 덱에서 빼기 · (.+)$/m.exec(done.stderr)?.[1] ?? '';
		expect(await shell(command)).toEqual({ code: 0, stderr: '', stdout: 'other · 구간 1개 지움\n' });
		for (const id of ['talk', 'other']) expect(await read(id)).toBe(seed[file(id)]);
	}, 60_000);

	it('확인하는 동안 자동 저장이 커밋하면 처음부터 다시 묻고 고친다', async () => {
		const { segment, read, root, answer, trial, calls } = await setup();
		// 서버가 요청을 거절하는 때와, 답한 뒤에 커밋이 달라진 때다.
		for (const when of ['before', 'after'] as const) {
			await put(root, seed);
			let commits = 1;
			answer[when] = async () => {
				if (commits-- > 0) await trial('commit', '-q', '--allow-empty', '-m', 'autosave');
			};
			calls.length = 0;
			expect(await segment('dup', 'talk', 'a')).toMatchObject({ code: 0, stderr: '' });
			expect(calls).toEqual(['status', 'scenes', 'status', 'scenes']);
			expect(labels(await read('talk'))).toEqual(['a', 'a', 'b', 'c', 'd']);
			answer[when] = null;
		}
	}, 60_000);

	it('세 번 묻는 동안 내내 커밋이 달라지면 쓰지 않고 다시 실행하라고 한다', async () => {
		const { segment, read, answer, trial, calls } = await setup();
		for (const when of ['before', 'after'] as const) {
			answer[when] = () => trial('commit', '-q', '--allow-empty', '-m', 'autosave');
			calls.length = 0;
			expect(await segment('dup', 'talk', 'a')).toEqual({ code: 1, stdout: '', stderr: `hub: ${stale}\n` });
			expect(calls).toEqual(['status', 'scenes', 'status', 'scenes', 'status', 'scenes']);
			answer[when] = null;
		}
		expect(await read('talk')).toBe(seed[file('talk')]);
		// 커밋이 아닌 까닭의 거절은 되풀이하지 않는다.
		answer.ready = { owner: 'hub' };
		calls.length = 0;
		expect((await segment('dup', 'talk', 'a')).stderr).toBe(`hub: ${notOwner}\n`);
		expect(calls).toEqual(['status']);
	}, 60_000);

	it('거절 글에 덱의 제어 문자를 그대로 내지 않는다', async () => {
		const { segment, root } = await setup();
		const mark = '\u001b[31m\n가짜';
		for (const deck of [
			{ ...talk, [mark]: 1 },
			{ ...talk, segments: [row(mark), row(mark), row('b')] }
		]) {
			await put(root, { [file('talk')]: JSON.stringify(deck) });
			for (const args of [['dup', 'talk', 'b'], ['cp', 'other', 'x', '--to', 'talk']]) {
				const done = await segment(...args);
				expect(done).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining('가짜') });
				expect(done.stderr.replace(/\n$/, '')).not.toMatch(/\p{Cc}/u);
			}
		}
	}, 60_000);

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

const short = (commit: string) => commit.slice(0, 12);
const drop = (root: string, id: string) => rm(join(root, 'decks', id), { recursive: true });

describe('hub deck history', () => {
	it('덱의 판을 새것부터 때와 종류, 달라진 구간의 번호·이름·id로 적고 이어 읽는다', async () => {
		const { root, first, hub } = await setup();
		const save = async (deck: DeckJson, title: string, minute: number) => {
			await put(root, { [file('talk')]: formatDeck(deck) });
			return commitAt(root, title, minute * 60);
		};
		await save({ ...talk, title: '새 제목' }, '덱 talk 저장', 20);
		const named = { ...talk, title: '새 제목', segments: [row('n', { props: { title: '첫\u001b[2J 장\n면' } }), ...talk.segments.slice(1)] };
		const last = await save(named, '덱 talk 저장', 21);
		const back = await save(talk, '덱 talk 저장 (restoreDeck)', 22);
		const files = await save({ ...talk, segments: talk.segments.slice(0, 3) }, '실험 작업 사본 저장', 60);
		const done = await hub('deck', 'history', 'talk');
		expect(done).toEqual({ code: 0, stderr: '', stdout: [
			`${short(files)} · 2026-01-01 10:00 · 파일 저장 · 뺌 4번 「map」 (d) · 저장한 사람 hub-test`,
			`${short(back)} · 2026-01-01 09:22 · 이력에서 되돌리기 · 더함 1번 「map」 (a) · 뺌 1번 「첫 [2J 장 면」 (n) · 덱 제목 · 저장한 사람 hub-test`,
			`${short(last)} · 2026-01-01 09:21 · 저장 2회 · 더함 1번 「첫 [2J 장 면」 (n) · 뺌 1번 「map」 (a) · 덱 제목 · 저장한 사람 hub-test`,
			`${short(first)} · 2026-01-01 09:00 · 다른 커밋 · 더함 1번 「map」 (a), 2번 「map」 (b), 3번 「map」 (c), 4번 「map」 (d) · 저장한 사람 hub-test`, ''
		].join('\n') });
		const older = await hub('deck', 'history', 'talk', '--more', short(files));
		expect(older.stdout.split('\n').map((line) => line.slice(0, 12))).toEqual([short(back), short(last), short(first), '']);
		const json = JSON.parse((await hub('deck', 'history', 'talk', '--json')).stdout);
		expect(json).toMatchObject({ deck: 'talk', more: null, versions: [
			{ commit: files, kind: 'files', count: 1, by: 'hub-test', difference: { removed: ['d'] } }, { commit: back, kind: 'restore' },
			{ commit: last, count: 2 }, { commit: first }
		] });
		expect(await hub('deck', 'history', 'talk', '--more', 'abcdef0')).toMatchObject({
			code: 1, stdout: '', stderr: expect.stringContaining('talk 덱의 이력에 없는 커밋입니다.')
		});
		expect(await hub('deck', 'history', 'none')).toMatchObject({
			code: 1, stderr: 'hub: 이 작업 공간의 이력에 none 덱이 없습니다. 덱 id를 확인하세요.\n'
		});
	}, 60_000);

	it('버전이 달라진 구간을 따로 적고, 보이는 모습이 그대로인지 가른다', async () => {
		const { root, hub, read } = await setup();
		const plain = { ...kept, segments: kept.segments.map((one) => ({ ...one, takes: undefined })) };
		const swapped = useTakes(kept.segments, 'a', 'old', { sceneOf: ({ scene }) => scene, commit: null });
		if (!Array.isArray(swapped)) throw new Error(swapped.refused);
		const saved: string[] = [];
		for (const deck of [plain, kept, { ...kept, segments: swapped }]) {
			await put(root, { [file('talk')]: formatDeck(deck) });
			saved.push(await commitAt(root, '덱 talk 저장', (saved.length + 1) * 1200));
		}
		const lines = (await hub('deck', 'history', 'talk')).stdout.split('\n');
		expect(lines[0]).toMatch(/ · 저장 · 고침 1번 「map」 \(a\) · 버전 바뀜 1번 「map」 \(a\) · 저장한 사람 hub-test$/);
		expect(lines[1]).toMatch(/ · 저장 · 버전 바뀜\(보이는 모습은 그대로\) 1번 「map」 \(a\) · 저장한 사람 hub-test$/);
		expect(await hub('deck', 'restore', 'talk', short(saved[1]))).toMatchObject({ code: 0, stderr: '' });
		expect(await read('talk')).toBe(formatDeck(kept));
	}, 60_000);

	it('덱을 적지 않으면 라이브에서 지운 덱을 새것부터 적고 되살린 덱은 뺀다', async () => {
		const { live, root, origin, hub } = await setup();
		expect(await hub('deck', 'history')).toEqual({ code: 0, stderr: '', stdout: '라이브에서 지운 덱이 없습니다.\n' });
		await drop(live, 'talk');
		const older = await commitAt(live, '덱 talk 삭제', 60);
		await drop(live, 'other');
		const newer = await commitAt(live, '덱 other 삭제', 120);
		const lines = `${short(newer)} · 2026-01-01 09:02 · other · 구간 2개\n${short(older)} · 2026-01-01 09:01 · talk · 구간 4개\n`;
		for (const cwd of [root, live]) expect(await runHub(['deck', 'history'], cwd, origin)).toEqual({ code: 0, stderr: '', stdout: lines });
		expect(JSON.parse((await hub('deck', 'history', '--json')).stdout)).toEqual({ deleted: [
			{ deck: 'other', commit: newer, at: Date.UTC(2026, 0, 1, 0, 2), segments: 2 },
			{ deck: 'talk', commit: older, at: Date.UTC(2026, 0, 1, 0, 1), segments: 4 }
		], shallow: false });
		const removed = (await runHub(['deck', 'history', 'talk'], live, origin)).stdout.split('\n')[0];
		expect(removed).toBe(`${short(older)} · 2026-01-01 09:01 · 삭제 · 저장한 사람 hub-test`);
		await put(live, { [file('talk')]: seed[file('talk')] });
		await commitAt(live, '덱 talk 삭제 되돌리기', 180);
		expect((await hub('deck', 'history')).stdout).toBe(lines.split('\n')[0] + '\n');

		// 이력의 일부만 받은 복제본에서는 온전한 목록이 아니라고 알린다.
		const part = join(live, '../part');
		await promisify(execFile)('git', ['clone', '-q', '--depth', '3', 'file://' + live, part]);
		expect((await runHub(['deck', 'history'], part, origin)).stdout).toBe(lines.split('\n')[0]
			+ '\n이 기기에는 예전 저장 기록이 일부만 있어, 더 오래전에 지운 덱은 보이지 않을 수 있습니다.\n');
		expect(JSON.parse((await runHub(['deck', 'history', '--json'], part, origin)).stdout)).toMatchObject({ shallow: true });
	}, 60_000);

	it('쓰는 법이 틀리면 2로 끝난다', async () => {
		const { hub } = await setup();
		for (const args of [
			['history', 'talk', 'other'], ['history', '--more', 'abcdef0'], ['history', 'talk', '--more', 'x'], ['history', '../x'],
			['restore'], ['restore', 'talk'], ['restore', 'talk', 'HEAD'], ['restore', 'talk', 'abc'], ['restore', 'talk', 'abcdef0', 'x']
		]) {
			expect(await hub('deck', ...args), args.join(' ')).toMatchObject({
				code: 2, stdout: '', stderr: expect.stringContaining(`사용법: hub deck ${args[0]}`)
			});
		}
	}, 60_000);
});

describe('hub deck restore', () => {
	it('앞자리가 둘 이상의 커밋에 맞으면 고르지 않는다', () => {
		const saves = ['abcd1', 'abcd2'].map((commit) => ({ commit, parent: '', at: 0, by: null, title: '', merge: false, before: null, after: '' }));
		expect(() => saveNamed(saves, 'abcd')).toThrow('abcd로 시작하는 커밋이 2개입니다. 더 길게 적으세요.');
		expect(saveNamed(saves, 'abcd2')).toBe(saves[1]);
		expect(saveNamed(saves, 'ffff')).toBeNull();
	});

	const hash = 'a'.repeat(64);

	it('현재 파일에 지원하지 않는 구간 열쇠가 있으면 지난 판으로 덮지 않는다', async () => {
		const { root, first, hub, read } = await setup();
		const text = JSON.stringify({ ...talk, segments: [{ ...talk.segments[0], futureSlide: true }] });
		await put(root, { [file('talk')]: text });
		expect(await hub('deck', 'restore', 'talk', short(first))).toMatchObject({ code: 1, stderr: expect.stringContaining('업데이트') });
		expect(await read('talk')).toBe(text);
	}, 60_000);

	it('있는 덱은 deck.json만 그 판의 바이트로 바꾼다', async () => {
		const { root, first, hub, read, trial } = await setup({ ...seed, 'decks/talk/NOTES.md': '처음' });
		await put(root, { [file('talk')]: formatDeck({ ...talk, segments: [] }), 'decks/talk/NOTES.md': '나중' });
		const later = await commitAt(root, '덱 talk 저장', 60);
		// 저장하지 않은 편집 위에서도 되돌린다.
		await put(root, { [file('talk')]: '{ 고치던 글' });
		expect(await hub('deck', 'restore', 'talk', short(first))).toEqual({
			code: 0, stderr: '', stdout: `talk · ${short(first)} 판으로 되돌림 · deck.json만 바꿈\n`
		});
		expect(await read('talk')).toBe(seed[file('talk')]);
		expect(await readFile(join(root, 'decks/talk/NOTES.md'), 'utf8')).toBe('나중');
		expect(await trial('status', '--porcelain')).toBe(' M decks/talk/deck.json\n');
		expect((await hub('deck', 'restore', 'talk', first)).stdout).toBe(`talk · 이미 ${short(first)} 판과 같습니다.\n`);
		expect((await hub('deck', 'restore', 'talk', later.slice(0, 7))).code).toBe(0);
		expect(JSON.parse(await read('talk')).segments).toEqual([]);
	}, 60_000);

	it('지운 덱은 지운 커밋으로도 요청과 제작 기록, 실행 권한까지 되살린다', async () => {
		const { root, live, hub, trial, git } = await setup({
			...seed, 'decks/talk/NOTES.md': '기록', 'decks/talk/requests/more.json': '{}', 'decks/talk/files/run.sh': '#!/bin/sh\n'
		});
		await chmod(join(live, 'decks/talk/files/run.sh'), 0o755);
		const kept = await commitAt(live, '실행 권한', 30);
		await drop(live, 'talk');
		const gone = await commitAt(live, '덱 talk 삭제', 60);
		expect(await hub('deck', 'restore', 'talk', gone)).toEqual({ code: 1, stdout: '', stderr:
			`hub: ${short(gone)} 커밋은 라이브에 있고 이 실험에는 아직 없습니다. hub catchup으로 라이브를 먼저 합친 뒤 다시 실행하세요.\n` });
		await trial('merge', '-q', '--ff-only', 'main');
		// 이 저장소에 있는 커밋이라도 다른 덱만 바꾼 것은 받지 않는다.
		await put(root, { [file('other')]: formatDeck({ ...other, title: '다른 덱' }) });
		const foreign = await commitAt(root, '덱 other 저장', 90);
		expect(await hub('deck', 'restore', 'talk', foreign)).toMatchObject({
			code: 1, stdout: '', stderr: expect.stringContaining('talk 덱의 이력에 없는 커밋입니다. 다른 덱이나 다른 실험의 커밋')
		});
		await mkdir(join(root, 'decks/talk'));
		expect(await hub('deck', 'restore', 'talk', gone)).toMatchObject({ code: 1, stderr: expect.stringContaining('폴더가 이미 있어') });
		await rmdir(join(root, 'decks/talk'));
		expect(await hub('deck', 'restore', 'talk', short(gone))).toEqual({
			code: 0, stderr: '', stdout: `talk · ${short(gone)} 커밋이 지우기 바로 앞의 판으로 되살림 · 파일 4개\n`
		});
		await trial('add', '-A');
		const tree = (await trial('write-tree')).trim();
		expect(await trial('ls-tree', '-r', tree, 'decks/talk/')).toBe(await git('ls-tree', '-r', kept, 'decks/talk/'));
	}, 60_000);

	it('합치기가 지운 덱은 지움으로 적고, 목록의 커밋으로 지우지 않았던 부모의 판을 폴더째 되살린다', async () => {
		const { live, root, hub, read, git, trial } = await setup({ ...seed, 'decks/talk/NOTES.md': '처음' });
		await drop(root, 'talk');
		const removed = await commitAt(root, '실험 작업 사본 저장', 60);
		const edit = formatDeck({ ...talk, title: '라이브가 고침' });
		await put(live, { [file('talk')]: edit, 'decks/talk/NOTES.md': '나중' });
		await commitAt(live, '덱 talk 저장', 120);
		await expect(trial('merge', '--no-commit', 'main')).rejects.toThrow();
		await trial('rm', '-rfq', 'decks/talk');
		const merged = await commitAt(root, '라이브 따라잡기', 180);
		const lines = (await hub('deck', 'history', 'talk')).stdout.split('\n');
		expect(lines[0]).toBe(`${short(merged)} · 2026-01-01 09:03 · 합치기 · 덱을 지움 · 저장한 사람 hub-test`);
		expect(lines).toContain(`${short(removed)} · 2026-01-01 09:01 · 파일 저장 · 덱을 지움 · 저장한 사람 hub-test`);
		await git('merge', '-q', '--ff-only', 'paper');
		expect((await hub('deck', 'history')).stdout).toBe(`${short(merged)} · 2026-01-01 09:03 · talk · 구간 4개\n`);
		expect(await hub('deck', 'restore', 'talk', short(merged))).toEqual({
			code: 0, stderr: '', stdout: `talk · ${short(merged)} 커밋이 지우기 바로 앞의 판으로 되살림 · 파일 2개\n`
		});
		expect(await read('talk')).toBe(edit);
		expect(await readFile(join(root, 'decks/talk/NOTES.md'), 'utf8')).toBe('나중');
	}, 60_000);

	it('제작 기록의 편집만 버린 합치기도 목록에 적고, 그 커밋으로 버린 기록까지 되살린다', async () => {
		const { live, root, hub, read, git, trial } = await setup({ ...seed, 'decks/talk/NOTES.md': '처음' });
		await drop(root, 'talk');
		await commitAt(root, '덱 talk 삭제', 60);
		await put(live, { 'decks/talk/NOTES.md': '나중' });
		await commitAt(live, '기록 저장', 120);
		await expect(trial('merge', '--no-commit', 'main')).rejects.toThrow();
		await trial('rm', '-rfq', 'decks/talk');
		const merged = await commitAt(root, '라이브 따라잡기', 180);
		await git('merge', '-q', '--ff-only', 'paper');
		expect((await hub('deck', 'history')).stdout).toBe(`${short(merged)} · 2026-01-01 09:03 · talk · 구간 4개\n`);
		expect(await hub('deck', 'restore', 'talk', short(merged))).toEqual({
			code: 0, stderr: '', stdout: `talk · ${short(merged)} 커밋이 지우기 바로 앞의 판으로 되살림 · 파일 2개\n`
		});
		expect(await read('talk')).toBe(seed[file('talk')]);
		expect(await readFile(join(root, 'decks/talk/NOTES.md'), 'utf8')).toBe('나중');
	}, 60_000);

	it('이름을 바꾼 뒤 옛 id로 새로 만든 덱을 합치기가 지웠으면 새로 만든 덱을 되살린다', async () => {
		const { live, root, hub, read, git, trial } = await setup();
		await git('mv', 'decks/talk', 'decks/moved');
		await put(live, { [file('moved')]: formatDeck({ ...talk, id: 'moved' }) });
		await commitAt(live, '덱 talk 이름 바꾸기', 60);
		const fresh = formatDeck(deckOf('talk', [row('z')], { title: '새로 만든 덱' }));
		await put(live, { [file('talk')]: fresh, 'decks/talk/NOTES.md': '처음' });
		await commitAt(live, '덱 talk 만들기', 120);
		await trial('merge', '-q', '--ff-only', 'main');
		// 덱 파일은 양쪽이 같고 노트만 한쪽이 고쳤다. 고친 쪽의 폴더가 돌아와야 한다.
		await put(root, { 'decks/talk/NOTES.md': '나중' });
		await commitAt(root, '기록 저장', 180);
		await put(live, { 'write-tests/live.json': '{}' });
		await commitAt(live, '다른 저장', 240);
		await trial('merge', '-q', '--no-commit', '--no-ff', 'main');
		await trial('rm', '-rfq', 'decks/talk');
		const merged = await commitAt(root, '라이브 따라잡기', 300);
		await git('merge', '-q', '--ff-only', 'paper');
		expect((await hub('deck', 'history')).stdout).toBe(`${short(merged)} · 2026-01-01 09:05 · talk · 구간 1개\n`);
		expect((await hub('deck', 'restore', 'talk', short(merged))).code).toBe(0);
		expect(await read('talk')).toBe(fresh);
		expect(await readFile(join(root, 'decks/talk/NOTES.md'), 'utf8')).toBe('나중');
	}, 60_000);

	it('덱 이력의 커밋과 목록에만 있는 합치기의 앞자리가 겹치면 고르지 않고 더 길게 적게 한다', async () => {
		const { live, root, hub, trial } = await setup({ ...seed, 'decks/talk/NOTES.md': '처음' });
		await drop(root, 'talk');
		const removed = await commitAt(root, '덱 talk 삭제', 60);
		await put(live, { 'decks/talk/NOTES.md': '나중' });
		await commitAt(live, '기록 저장', 120);
		await expect(trial('merge', '--no-commit', 'main')).rejects.toThrow();
		await trial('rm', '-rfq', 'decks/talk');
		await commitAt(root, '라이브 따라잡기', 180);
		// 글만 바꿔 가며 지운 커밋과 앞 네 자리가 같은 합치기를 만든다.
		const text = await trial('cat-file', 'commit', 'HEAD');
		const hash = (body: string) => createHash('sha1').update(`commit ${Buffer.byteLength(body)}\0${body}`).digest('hex');
		let body = text;
		for (let i = 0; !hash(body).startsWith(removed.slice(0, 4)); i++) body = `${text}${i}\n`;
		const path = join(live, '.git/twin');
		await writeFile(path, body);
		const merged = (await trial('hash-object', '-t', 'commit', '-w', '--no-filters', path)).trim();
		expect(merged).toBe(hash(body));
		await trial('reset', '-q', '--hard', merged);

		expect(await hub('deck', 'restore', 'talk', merged.slice(0, 4))).toEqual({
			code: 1, stdout: '', stderr: `hub: ${merged.slice(0, 4)}로 시작하는 커밋이 2개입니다. 더 길게 적으세요.\n`
		});
		expect(await trial('status', '--porcelain')).toBe('');
		expect((await hub('deck', 'restore', 'talk', short(merged))).code).toBe(0);
		expect(await readFile(join(root, 'decks/talk/NOTES.md'), 'utf8')).toBe('나중');
	}, 60_000);

	it('테마나 매체가 없거나 읽을 수 없는 판이면 아무것도 쓰지 않고, 없는 장면은 알리고 되살린다', async () => {
		const { root, hub, trial } = await setup({ ...seed, 'themes/night--en/theme.css': ':root {}', [`media/meta/aa/${hash}.json`]: '{}' });
		const save = async (deck: DeckJson, minute: number) => {
			await put(root, { [file('talk')]: formatDeck(deck) });
			return commitAt(root, '덱 talk 저장', minute * 60);
		};
		const themed = await save({ ...talk, theme: 'night--en' }, 20);
		const image = await save({ ...talk, segments: [row('a', { props: { label: 'media:' + hash } })] }, 40);
		const bad = await save({ ...talk, segments: [row('a', { props: { label: 3 } })] }, 60);
		await save({ ...talk, segments: [row('a'), row('b', { scene: 'lost' })] }, 80);
		for (const commit of [themed, image]) expect((await hub('deck', 'restore', 'talk', commit)).code).toBe(0);
		await rm(join(root, 'themes'), { recursive: true });
		await rm(join(root, 'media'), { recursive: true });
		await trial('checkout', '-q', '--', 'decks');
		await drop(root, 'talk');
		const gone = await commitAt(root, '정리', 6000);
		for (const [commit, words] of [
			[themed, 'night--en 테마가 없습니다.'], [image, '등록되지 않은 매체가 1개 있습니다. ' + hash], [bad, '지금 형식으로 읽을 수 없습니다.']
		]) {
			expect(await hub('deck', 'restore', 'talk', commit)).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining(words) });
			expect(await trial('status', '--porcelain', '-uall')).toBe('');
		}
		expect(await hub('deck', 'restore', 'talk', gone)).toEqual({ code: 0, stderr: '', stdout:
			`talk · ${short(gone)} 커밋이 지우기 바로 앞의 판으로 되살림 · 파일 1개\ntalk · 2번 구간의 lost 장면 선언이 없습니다.\n` });
	}, 60_000);
});
