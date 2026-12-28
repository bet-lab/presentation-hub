/** 빌드한 hub deck take가 실제 작업 사본의 덱 파일과 커밋을 읽고 구간의 버전을 바꾼다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runAuthoring } from '../../src/apps/hub-server/authoring.server.ts';
import { formatDeck, type DeckJson, type SegmentJson } from '../../src/slices/deck-editing/format.wire.ts';
import { lookOf } from '../../src/slices/deck-editing/takes.client.ts';
import { HUB } from '../helpers/build.ts';
import { commitAt, deckCommands, put, runHub } from '../helpers/deck-commands.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';

const DECK = 'decks/talk/deck.json';
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'card', sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const talk: DeckJson = {
	v: 1, id: 'talk', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [row('a', { notes: '첫 노트' }), row('b'), row('c', { part: 'p' }), row('d', { scene: 'plain' })]
};
const seed = {
	[DECK]: formatDeck(talk),
	'package.json': '{ "name": "take-test-content", "private": true, "type": "module" }\n',
	'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n",
	'.gitignore': 'node_modules/\n*.log\n',
	'scenes/_shared/line.ts': "export const line = '첫 줄';\n",
	'scenes/card/scene.ts': sceneTs('card'),
	'scenes/card/Scene.svelte': sceneSvelte('처음 그림', "import { line } from '../_shared/line.ts';\n\tvoid line;"),
	'scenes/plain/scene.ts': sceneTs('plain'),
	'scenes/plain/Scene.svelte': sceneSvelte('다른 장면')
};
const metas = ['card', 'plain'].map((id) => ({
	id, version: 1, name: id, kind: 'slide', fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null
}));

async function setup() {
	const work = await deckCommands(seed);
	work.answer.scenes = { scenes: metas };
	const text = () => readFile(join(work.root, DECK), 'utf8');
	const segments = async (): Promise<SegmentJson[]> => JSON.parse(await text()).segments;
	let second = 0;
	const memory = new Map();
	return {
		...work, text, segments,
		/** 장면을 묻는 요청에, 서버처럼 저장한 커밋을 지어 본 답을 준다 */
		build: () => {
			work.answer.before = async () => {
				const built = await runAuthoring({
					hubRoot: HUB, contentRoot: work.root, commit: await work.head(), testResources: false,
					cacheDir: join(work.live, '..', 'cache'), captureEngine: 'chromium', memory
				}, { action: 'scenes' });
				if (built.state !== 'scenes') throw new Error(JSON.stringify(built));
				work.answer.scenes = built;
			};
		},
		take: (...args: string[]) => work.hub('deck', 'take', ...args),
		save: () => commitAt(work.root, '저장', second += 60),
		/** 구간 하나의 모습을 고친다. 버전과 다른 구간은 그대로 둔다 */
		edit: async (id: string, more: Partial<SegmentJson>) => {
			const deck: DeckJson = JSON.parse(await text());
			await put(work.root, { [DECK]: formatDeck({
				...deck, segments: deck.segments.map((segment) => segment.id === id ? { ...segment, ...more } : segment)
			}) });
		},
		/** scenes/ 를 마지막으로 바꾼 커밋 */
		sceneAt: async () => (await work.trial('log', '-1', '--format=%H', 'HEAD', '--', 'scenes')).trim()
	};
}
const idIn = (stdout: string) => [...stdout.matchAll(/\(([0-9a-f-]{36})\)/g)].map(([, id]) => id ?? '');

describe('hub deck take', () => {
	it('남기고 고친 뒤 되돌리면 모습이 처음과 같고, 버전을 지워 하나만 남으면 덱에 그 버전의 id만 더해진다', async () => {
		const { take, text, segments, edit, save, sceneAt } = await setup();
		const keep = await take('keep', 'talk', 'a', '--name', '시안', '--why', '글을 줄였다');
		expect(keep).toMatchObject({ code: 0, stderr: '' });
		const [first = ''] = idIn(keep.stdout);
		// 이어서 고칠 버전은 버전이 없던 구간의 모습 그대로라 구간과 id가 같다.
		const second = 'a';
		expect(keep.stdout).toBe(`talk · 1번 「a」 (a)의 「버전 1」 (${first}) 버전을 남김 · 이어서 고칠 새 버전 「시안」 (${second})\n`);
		const at = await sceneAt();
		expect((await segments())[0]).toMatchObject({ takes: [
			{ id: first, at, notes: '첫 노트' }, { id: second, name: '시안', why: '글을 줄였다', use: true }
		] });

		await edit('a', { props: { title: '시안의 글' }, notes: '시안의 노트' });
		await save();
		expect(await take('use', 'talk', 'a', '버전 1')).toEqual({
			code: 0, stderr: '', stdout: `talk · 1번 「시안의 글」 (a) 버전을 「시안」 (${second})에서 「버전 1」 (${first})로 바꿈\n`
		});
		const [a = row('x'), ...rest] = await segments();
		expect(lookOf(a)).toEqual(lookOf(talk.segments[0] ?? row('x')));
		expect(a.takes?.[1]).toMatchObject({ id: second, at, props: { title: '시안의 글' }, notes: '시안의 노트' });
		expect(formatDeck({ ...talk, segments: rest })).toBe(formatDeck({ ...talk, segments: talk.segments.slice(1) }));

		const before = await text();
		expect(await take('use', 'talk', 'a', first)).toMatchObject({ code: 0, stdout: expect.stringContaining('이미 쓰는 버전입니다.') });
		expect(await text()).toBe(before);
		expect((await take('rm', 'talk', 'a', '시안')).stdout).toContain('버전이 없는 구간이 되었습니다.');
		const [was = row('x'), ...others] = talk.segments;
		expect(await text()).toBe(formatDeck({ ...talk, segments: [{ ...was, take: first }, ...others] }));
	}, 60_000);

	it('저장하지 않은 장면 변경이 있으면 그 장면의 구간만 거절하고 파일을 그대로 둔다. 무시한 파일은 변경이 아니다', async () => {
		const { take, text, root, save, trial } = await setup();
		await put(root, { 'scenes/_shared/line.ts': "export const line = '고친 줄';\n" });
		expect(await take('keep', 'talk', 'a')).toMatchObject({
			code: 1, stdout: '', stderr: expect.stringContaining('hub save를 먼저 실행하세요.')
		});
		expect(await text()).toBe(seed[DECK]);
		expect(await trial('status', '--porcelain')).toBe(' M scenes/_shared/line.ts\n');
		expect(await take('keep', 'talk', 'd')).toMatchObject({ code: 0 });
		await save();
		await put(root, { 'scenes/card/notes.log': '적어 둔 글\n' });
		expect(await take('keep', 'talk', 'a')).toMatchObject({ code: 0 });
		expect(await take('keep', 'talk', 'c')).toMatchObject({ code: 1, stderr: expect.stringContaining('(part)') });
	}, 60_000);

	it('장면을 제자리에서 고친 뒤 바꾸면 남길 때의 커밋에 묶고, 짝도 함께 바꾼다', async () => {
		const { take, segments, root, save, edit, sceneAt, build } = await setup();
		build();
		await take('keep', 'talk', 'a');
		await take('keep', 'talk', 'b');
		expect(await take('pair', 'talk', 'a', '버전 1', 'b', '버전 1')).toMatchObject({ code: 0, stdout: expect.stringContaining('짝지음') });
		await edit('a', { props: { title: '고친 글' } });
		await save();
		const old = await sceneAt();
		await put(root, { 'scenes/_shared/line.ts': "export const line = '고친 줄';\n" });
		await save();
		const now = await sceneAt();
		expect(now).not.toBe(old);
		const used = await take('use', 'talk', 'a', '버전 1');
		expect(used).toMatchObject({ code: 0, stderr: '' });
		expect(used.stdout.trimEnd().split('\n')).toEqual([
			expect.stringContaining(`· 그림은 ${old.slice(0, 12)} 커밋의 card 장면`), expect.stringContaining('talk · 2번')
		]);
		const [a, b] = await segments();
		expect([a?.scene, b?.scene]).toEqual([`card@${old}`, `card@${old}`]);
		for (const segment of [a, b]) expect(segment?.takes?.[1]).toMatchObject({ scene: 'card', at: now });
		// 되돌아오면 지금 장면을 쓰고, 물러난 쪽은 묶인 이름을 그대로 갖는다
		expect((await take('use', 'talk', 'b', '버전 2')).code).toBe(0);
		const [, back] = await segments();
		expect(back).toMatchObject({ scene: 'card', takes: [{ scene: 'card@' + old }, { use: true }] });
		expect(back?.takes?.[0]).not.toHaveProperty('at');
	}, 120_000);

	it('지어지지 않는 버전과 없는 장면은 바꾸지 않고, 그림이 같으면 커밋에 묶지 않는다', async () => {
		const { take, segments, text, root, save, edit, build } = await setup();
		build();
		const plain = (color: string) => ({
			'scenes/plain/Scene.svelte': sceneSvelte('다른 장면', "import './look.css';"), 'scenes/plain/look.css': `.label { color: ${color}; }\n`
		});
		await put(root, { ...plain('red'), 'scenes/_shared/spare.ts': 'export const spare = 1;\n' });
		await save();
		for (const id of ['a', 'd']) expect(await take('keep', 'talk', id)).toMatchObject({ code: 0, stderr: '' });
		await edit('a', { props: { title: '고친 글' } });
		await edit('b', { takes: [
			{ id: '00000000-0000-4000-8000-000000000001', name: '없는 장면', ...lookOf(row('b', { scene: 'gone' })) },
			{ id: '00000000-0000-4000-8000-000000000002', name: '지금', use: true }
		] });
		// card는 _shared/의 다른 파일을 쓰지만 spare.ts는 쓰지 않는다
		await put(root, { ...plain('blue'), 'scenes/_shared/spare.ts': 'export const spare = 2;\n' });
		await save();
		const before = await text();
		for (const [id, name, reason] of [['d', '버전 1', '.css 파일이 현재 컴포넌트의 것과 다릅니다'], ['b', '없는 장면', 'gone 장면이 없습니다']] as const) {
			expect(await take('use', 'talk', id, name)).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining(reason) });
		}
		expect(await text()).toBe(before);
		expect(await take('use', 'talk', 'a', '버전 1')).toMatchObject({ code: 0, stderr: '', stdout: expect.not.stringContaining('그림은') });
		expect((await segments())[0]).toMatchObject({ scene: 'card', props: { title: 'a' } });
	}, 120_000);

	it('앞 커밋의 모습과 커밋을 적고 덱 검사를 통과한다. 같은 모습은 다시 더하지 않는다', async () => {
		const { take, segments, root, save, edit, sceneAt, hub, text, build } = await setup();
		build();
		const old = await sceneAt();
		await edit('a', { props: { title: '둘째 글' } });
		const then = await save();
		await put(root, { 'scenes/card/Scene.svelte': sceneSvelte('고친 그림') });
		await edit('a', { props: { title: '셋째 글' }, notes: '셋째 노트' });
		await save();
		const now = await text();
		const add = await take('add', 'talk', 'a', '--from', then.slice(0, 10), '--name', '둘째', '--why', '되살림');
		expect(add).toMatchObject({ code: 0, stderr: '' });
		expect(add.stdout).toContain(`${then.slice(0, 12)} 커밋의 모습 · 쓰는 버전은 그대로\ntalk · 지금 모습은 「버전 1」`);
		const [a, ...rest] = await segments();
		expect(a).toMatchObject({ props: { title: '셋째 글' }, takes: [
			{ name: '버전 1', use: true },
			{ name: '둘째', why: '되살림', made: '2026-01-01', scene: 'card', at: old, props: { title: '둘째 글' }, notes: '첫 노트' }
		] });
		expect(rest).toEqual(JSON.parse(now).segments.slice(1));

		const written = await text();
		expect(await take('add', 'talk', 'a', '--from', then)).toMatchObject({ code: 0, stdout: expect.stringContaining('「둘째」') });
		expect(await text()).toBe(written);
		const checked = await hub('deck', 'check', 'talk', '--no-draw', '--json');
		expect(checked, checked.stderr).toMatchObject({ code: 0 });
		expect(JSON.parse(checked.stdout).issues).toEqual([]);

		// 더한 뒤 저장하지 않으면 허브가 그 장면을 지어 보지 않았다
		expect(await take('use', 'talk', 'a', '둘째')).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining('hub save를 먼저 실행') });
		expect(await text()).toBe(written);
		await save();
		expect((await take('use', 'talk', 'a', '둘째')).stdout).toContain(`그림은 ${old.slice(0, 12)} 커밋의 card 장면`);
		const after = await hub('deck', 'check', 'talk', '--no-draw');
		expect(after, after.stdout).toMatchObject({ code: 0 });
	}, 120_000);

	it('덱의 이름을 바꾸기 전의 커밋에서도 버전을 더한다', async () => {
		const { take, root, save, edit, trial, build } = await setup();
		build();
		await edit('a', { props: { title: '둘째 글' } });
		const then = await save();
		const talk = 'decks/talk/deck.json';
		const now = JSON.parse(await readFile(join(root, talk), 'utf8'));
		await trial('mv', 'decks/talk', 'decks/next');
		await put(root, { 'decks/next/deck.json': formatDeck({ ...now, id: 'next', segments: now.segments.map((row: SegmentJson) =>
			row.id === 'a' ? { ...row, props: { title: '셋째 글' } } : row) }) });
		await save();
		expect(await take('add', 'next', 'a', '--from', then, '--name', '둘째')).toMatchObject({ code: 0, stderr: '' });
		const [a] = JSON.parse(await readFile(join(root, 'decks/next/deck.json'), 'utf8')).segments;
		expect(a.takes).toMatchObject([{ use: true }, { name: '둘째', props: { title: '둘째 글' } }]);
	}, 120_000);

	it('이력 밖의 커밋, 그 커밋에 없는 덱과 구간은 까닭을 말하고 더하지 않는다', async () => {
		const { take, text, git, first, live, origin } = await setup();
		const tree = (await git('rev-parse', 'HEAD^{tree}')).trim();
		const stray = (await git('commit-tree', tree, '-m', '떠도는 커밋')).trim();
		for (const [args, message] of [
			[['a', '--from', stray], '이 작업 사본의 이력에 없습니다'],
			[['a', '--from', 'abcd1234'], 'abcd1234 커밋을 찾지 못했습니다'],
			[['a', '--from', first, '--segment', 'gone'], 'gone 구간이 없습니다'],
			[['z', '--from', first], 'z 구간이 없습니다'],
			[['c', '--from', first], '(part)']
		] as const) {
			expect(await take('add', 'talk', ...args)).toMatchObject({ code: 1, stdout: '', stderr: expect.stringContaining(message) });
		}
		// 지금과 같은 모습이면 버전을 만들지 않는다
		expect(await take('add', 'talk', 'a', '--from', first)).toMatchObject({ code: 0, stdout: expect.stringContaining('지금 모습과 같아') });
		expect(await text()).toBe(seed[DECK]);
		expect(await runHub(['deck', 'take', 'ls', 'talk', 'a'], live)).toEqual({ code: 0, stderr: '', stdout: '1번 「a」 (a) · 버전이 없습니다.\n' });
		expect(await runHub(['deck', 'take', 'keep', 'talk', 'a'], live, origin)).toMatchObject({ code: 1, stderr: expect.stringContaining('실험 작업 사본') });
	}, 60_000);

	it('버전을 차례대로 보이고, 이름이 겹치면 id를 보이며 거절한다', async () => {
		const { take, text } = await setup();
		expect(await take('ls', 'talk')).toEqual({ code: 0, stderr: '', stdout: 'talk · 버전이 있는 구간이 없습니다.\n' });
		await take('keep', 'talk', 'a', '--name', '시안');
		await take('keep', 'talk', 'a', '--name', '시안', '--why', '\u001b[31m두\n줄');
		await take('keep', 'talk', 'b');
		await take('pair', 'talk', 'a', '버전 1', 'b', '버전 1');
		const listed = await take('ls', 'talk');
		expect(listed.stdout.trimEnd().split('\n')).toEqual([
			'1번 「a」 (a) · 버전 3개',
			expect.stringMatching(/^ {2}1 · 버전 1 · id \S+ · \d{4}-\d\d-\d\d · 짝 2번 「b」 \(b\)의 「버전 1」/),
			expect.stringMatching(/^ {2}2 · 시안 · id \S+ · \d{4}-\d\d-\d\d$/),
			expect.stringMatching(/^ {2}3 · 시안 · id \S+ · 쓰는 중 · \d{4}-\d\d-\d\d · 메모 +\[31m두 줄$/),
			'2번 「b」 (b) · 버전 2개', expect.any(String), expect.stringContaining('쓰는 중')
		]);
		const before = await text();
		const ids = JSON.parse(before).segments[0].takes.slice(1).map(({ id }: { id: string }) => id);
		expect(await take('use', 'talk', 'a', '시안')).toMatchObject({ code: 1, stderr: expect.stringContaining(ids.join(', ')) });
		expect(await take('rm', 'talk', 'a', ids[1])).toMatchObject({ code: 1, stderr: expect.stringContaining('지울 수 없습니다') });
		expect(await text()).toBe(before);
		expect((await take('name', 'talk', 'a', ids[0], '둘째', '--why', '메모')).stdout).toContain('이름을 「둘째」로 바꿈');
		expect((await take('pair', 'talk', '--off', 'a', '버전 1')).stdout).toMatch(/짝에서 뺌[^\n]*\n.*짝을 잃었습니다/);
	}, 60_000);

	it('구간을 여럿 적으면 덱을 한 번 쓰고, 하나라도 할 수 없으면 까닭을 모두 적고 쓰지 않는다', async () => {
		const { take, text, segments, first } = await setup();
		const failed = await take('keep', 'talk', 'a', 'c', 'gone');
		expect(failed).toMatchObject({ code: 1, stdout: '' });
		expect(failed.stderr.trimEnd().split('\n')).toEqual([
			'hub: talk 덱의 구간 3개 가운데 2개를 할 수 없어 아무것도 쓰지 않았습니다.',
			expect.stringMatching(/^ {2}c · .*\(part\)/), expect.stringMatching(/^ {2}gone · .*구간이 없습니다/)
		]);
		expect(await text()).toBe(seed[DECK]);
		// 그때와 같은 모습이라 둘 다 더하지 않는다
		expect((await take('add', 'talk', 'a', 'b', '--from', first)).stdout.match(/더하지 않았습니다/g)).toHaveLength(2);
		expect(await text()).toBe(seed[DECK]);
		const kept = await take('keep', 'talk', 'a', 'b', 'd', '--name', '시안');
		expect(kept.stdout.trimEnd().split('\n')).toHaveLength(3);
		const names = ['버전 1', '시안'];
		expect((await segments()).map(({ takes }) => takes?.map(({ name }) => name))).toEqual([names, names, undefined, names]);
		expect(await take('add', 'talk', 'a', 'b', '--from', first, '--segment', 'a')).toMatchObject({ code: 2 });
	}, 120_000);

	it('여러 구간의 버전을 한 번에 지우고, 쓰는 버전이나 없는 버전이 섞이면 까닭을 모두 적고 아무것도 지우지 않는다', async () => {
		const { take, text, segments, calls } = await setup();
		await take('keep', 'talk', 'a', 'b', 'd');
		await take('keep', 'talk', 'a');
		await take('pair', 'talk', 'a', '버전 1', 'b', '버전 1');
		const before = await text();
		const failed = await take('rm', 'talk', 'a', '버전 1', 'b', '버전 2', 'd', '없는 이름');
		expect(failed).toMatchObject({ code: 1, stdout: '' });
		expect(failed.stderr.trimEnd().split('\n')).toEqual([
			'hub: talk 덱의 버전 3개 가운데 2개를 할 수 없어 아무것도 쓰지 않았습니다.',
			expect.stringMatching(/^ {2}b 버전 2 · .*지울 수 없습니다/), expect.stringMatching(/^ {2}d 없는 이름 · /)
		]);
		expect(await text()).toBe(before);
		const asked = calls.length;
		const done = await take('rm', 'talk', 'a', '버전 1', 'a', '버전 2', 'd', '버전 1');
		expect(done).toMatchObject({ code: 0, stderr: '' });
		expect(done.stdout.match(/버전을 지움/g)).toHaveLength(3);
		expect(done.stdout).toMatch(/2번 「b」 \(b\)의 「버전 1」[^\n]*짝을 잃었습니다/);
		expect((await segments()).map(({ takes }) => takes?.map(({ name, pair }) => [name, pair]))).toEqual([
			undefined, [['버전 1', expect.any(String)], ['버전 2', undefined]], undefined, undefined
		]);
		expect(calls.slice(asked)).toEqual(['status']);
	}, 120_000);

	it('구간을 한 구간의 버전으로 합치고, 하나씩 꺼내면 처음 파일이 된다', async () => {
		const { take, text, segments, sceneAt, calls, build } = await setup();
		build();
		const merged = await take('merge', 'talk', 'b', 'a', 'd');
		expect(merged).toMatchObject({ code: 0, stderr: '' });
		expect(merged.stdout.trimEnd().split('\n')).toEqual([
			'talk · 2번 「b」 (b)에 구간 2개를 합쳐 버전 3개가 됨 · 쓰는 모습은 그대로',
			'talk · 1번 「a」 (a) 구간은 버전이 되어 목록에서 빠졌습니다.', 'talk · 4번 「d」 (d) 구간은 버전이 되어 목록에서 빠졌습니다.'
		]);
		const at = await sceneAt();
		expect(await segments()).toMatchObject([
			{ id: 'b', props: { title: 'b' }, takes: [{ id: 'a', at, notes: '첫 노트' }, { id: 'b', use: true }, { id: 'd', at, scene: 'plain' }] }, { id: 'c' }
		]);
		expect(calls).toEqual(['status']);
		const before = await text();
		expect(await take('split', 'talk', 'b', 'b')).toMatchObject({ code: 1, stderr: expect.stringContaining('꺼낼 수 없습니다') });
		expect(await take('merge', 'talk', 'b', 'c', 'gone')).toMatchObject({ code: 1, stderr: expect.stringMatching(/\(part\)[\s\S]*구간이 없습니다/) });
		expect(await text()).toBe(before);
		expect((await take('split', 'talk', 'b', 'd')).stdout).toMatch(/^talk · 1번 「b」 \(b\)의 「버전 3」 \(d\) 버전을 2번 「d」 \(d\) 구간으로 꺼냄\n$/);
		expect((await take('split', 'talk', 'b', 'a')).stdout).toContain('버전이 없는 구간이 되었습니다');
		// 꺼낸 구간은 원래 구간 바로 뒤에 선다
		const out = await segments();
		expect(out.map(({ id }) => id)).toEqual(['b', 'a', 'd', 'c']);
		expect([...out].sort((x, y) => x.id.localeCompare(y.id))).toEqual(talk.segments);
	}, 180_000);

	it('그릴 장면이 바뀌지 않는 명령은 장면 목록을 묻지 않는다', async () => {
		const { take, calls } = await setup();
		for (const args of [
			['keep', 'talk', 'a', 'b'], ['pair', 'talk', 'a', '버전 1', 'b', '버전 1'], ['name', 'talk', 'a', '버전 1', '첫 모습'],
			['rm', 'talk', 'b', '버전 1'], ['ls', 'talk']
		]) expect(await take(...args), args.join(' ')).toMatchObject({ code: 0, stderr: '' });
		expect(calls).toEqual(['status', 'status', 'status', 'status']);
		expect(await take('use', 'talk', 'a', '첫 모습')).toMatchObject({ code: 0 });
		expect(calls.slice(4)).toEqual(['status', 'scenes']);
	}, 120_000);

	it('쓰는 법이 틀리면 허브에 묻지 않고 2로, 허브가 맡은 실험이면 1로 끝난다', async () => {
		const { take, calls, answer, text } = await setup();
		for (const args of [
			[], ['ls'], ['ls', 'talk', 'a', 'b'], ['ls', '../x'], ['keep', 'talk'], ['keep', 'talk', 'a', '--name', ' '],
			['keep', 'talk', 'a', '--from', 'abcd'], ['add', 'talk', 'a'], ['add', 'talk', 'a', '--from', 'main'], ['use', 'talk', 'a'],
			['name', 'talk', 'a', 'x'], ['name', 'talk', 'a', 'x', ''], ['pair', 'talk', 'a', 'x'], ['pair', 'talk', 'a', 'x', 'b'],
			['pair', 'talk', '--off'], ['rm', 'talk', 'a'], ['rm', 'talk', 'a', 'x', 'b'], ['swap', 'talk', 'a', 'x'], ['merge', 'talk', 'a'], ['merge', 'talk', 'a', 'a'],
			['split', 'talk', 'a']
		]) {
			expect(await take(...args), args.join(' ')).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining('사용법: hub deck take ls') });
		}
		expect(await take('--help')).toMatchObject({ code: 0, stdout: expect.stringContaining('--from <커밋>') });
		expect(calls).toEqual([]);
		answer.ready = { owner: 'hub' };
		expect(await take('keep', 'talk', 'a')).toMatchObject({ code: 1, stderr: expect.stringContaining('파일 편집 권한이 없습니다.') });
		expect(await text()).toBe(seed[DECK]);
	}, 60_000);
});

describe('hub scenes copy', () => {
	it('묶인 장면을 새 폴더로 꺼내고 결과를 알린다. 이미 있거나 읽지 못하면 아무것도 만들지 않는다', async () => {
		const { root, hub, save, sceneAt, trial, text, calls } = await setup();
		const at = await sceneAt();
		await put(root, { 'scenes/_shared/line.ts': "export const line = '고친 줄';\n", 'scenes/card/Scene.svelte': sceneSvelte('고친 그림') });
		await save();
		const deck = await text();
		expect(await hub('scenes', 'copy', `card@${at}`, 'card--old')).toEqual({ code: 0, stderr: '', stdout: [
			`${at.slice(0, 12)} 커밋의 card 장면을 card--old로 복사함 · scenes/card--old · 파일 3개`,
			'함께 쓰는 파일 1개는 지금과 달라 새 폴더 안으로 가져옴 · _shared/line.ts', ''
		].join('\n') });
		const file = (path: string) => readFile(join(root, 'scenes/card--old', path), 'utf8');
		expect(await file('Scene.svelte')).toBe(sceneSvelte('처음 그림', "import { line } from './_shared/line.ts';\n\tvoid line;"));
		expect(await file('_shared/line.ts')).toBe("export const line = '첫 줄';\n");
		expect(await file('scene.ts')).toContain("id: 'card--old', variantOf: 'card'");
		expect(await text()).toBe(deck);
		await put(root, { 'scenes/plain/Scene.svelte': sceneSvelte('다른 장면', "import './look.css';"), 'scenes/plain/look.css': '.label { color: red; }\n' });
		expect(await hub('scenes', 'copy', 'plain', 'plain--new')).toEqual({ code: 0, stderr: '', stdout: [
			'plain 장면을 plain--new로 복사함 · scenes/plain--new · 파일 3개',
			'경고 · .css 파일 1개의 클래스는 문서 전체에 닿아, 원래 장면과 한 덱에 있으면 서로의 그림을 바꿈 · plain--new/look.css',
			'고치기 전에 그 스타일을 Scene.svelte의 <style>로 옮기세요.', ''
		].join('\n') });
		// 저장한 커밋이 지어지지 않아도 꺼낼 수 있게 장면 목록을 묻지 않는다
		expect(calls).toEqual(['status', 'status']);

		const before = await trial('status', '--porcelain', '--untracked-files=all');
		expect(await hub('scenes', 'copy', 'card', 'card--old')).toMatchObject({ code: 1, stderr: expect.stringContaining('이미 있습니다') });
		expect(await hub('scenes', 'copy', 'none', 'other')).toMatchObject({ code: 1, stderr: expect.stringContaining('none 장면이') });
		expect(await hub('scenes', 'copy', 'card')).toMatchObject({ code: 2, stderr: expect.stringContaining('사용법: hub scenes copy') });
		expect(await trial('status', '--porcelain', '--untracked-files=all')).toBe(before);
		// 목록 명령의 출력은 그대로다
		expect(JSON.parse((await hub('scenes')).stdout)).toMatchObject({ scenes: [{ id: 'card' }, { id: 'plain' }] });
	});
});
