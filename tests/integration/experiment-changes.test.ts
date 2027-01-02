/** 실험의 비교·승인·돌려보내기를 응답과 Git, 작업 사본의 파일로 확인한다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { putFiles } from '../../src/slices/content-landing/experiment-save.server.ts';
import { commandCheckout, createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { deck, name, openChanges, segment } from './changes-fixture.ts';
import { fixture, format, path } from './deck-save-fixture.ts';

type Body = {
	blocks: { code: string; message: string; waiting?: true }[];
	decks: { id: string; canvas: object; segments: { id: string; kind: string; causes: string[]; both: boolean }[] }[];
};
const rows = ({ decks }: Body) =>
	decks.flatMap(({ segments }) => segments.map(({ id, kind, causes, both }) => [id, kind, causes.join(), both]));
const codes = ({ blocks }: Body) => blocks.map(({ code }) => code);
/** 합치면서 저절로 남긴 버전을 뺀 덱의 글이다. 남기는 규칙은 land-takes.test.ts가 본다. */
const shown = (text: string) => format(JSON.parse(text, (key, value) => (key === 'takes' ? undefined : value)));

describe('비교', () => {
	it('공통 조상에서 실험으로 바뀐 구간만 싣고, 라이브에서만 바뀐 구간과 양쪽에서 고친 구간을 가른다', async () => {
		const { commitLive, edit, changes, tip, git } = await openChanges();
		const base = await tip(git);
		await edit({ [path]: format(deck(segment('a', '실험'), segment('c'), segment('d'))) });
		const quiet = await changes();
		expect(quiet).toMatchObject({ base, live: base, head: await tip(), owner: 'files', blocks: [], outside: [] });
		expect(quiet.tag).toMatch(/^"[0-9a-f]{64}"$/);
		expect(rows(quiet)).toEqual([['a', 'changed', 'props', false], ['b', 'removed', '', false], ['d', 'added', '', false]]);
		expect(quiet.decks).toMatchObject([{ id: 'book', title: '책', kind: 'changed', settings: [], theme: false }]);
		expect(quiet.decks[0].segments[0]).toMatchObject({
			now: { number: 1, first: 0, count: 1, segment: { props: { title: 'a' } } }, next: { segment: { props: { title: '실험' } } }
		});

		await commitLive({ [path]: format(deck(segment('a', '라이브'), segment('b'), segment('c', '라이브만'))) });
		const both = await changes();
		expect(rows(both).map(([id, , , apart]) => [id, apart])).toEqual([['a', true], ['b', false], ['d', false]]);
		// Git도 같은 줄에서 충돌하지만 푸는 방법이 같아 한 번만 알린다.
		expect(both.blocks).toEqual([{ code: 'both', message: '라이브에서도 고친 곳이 있어 합칠 수 없습니다(「책」 1번). 실험 폴더에서 hub catchup으로 라이브를 받아 어느 쪽을 쓸지 정하세요.' }]);
		expect(both.tag).not.toBe(quiet.tag);
	}, 60_000);

	it('맞닿은 줄의 충돌을 승인 전에 알리고 라이브와 실험의 커밋, 브랜치, 파일을 바꾸지 않는다', async () => {
		const { commitLive, edit, changes, git, trial, tip } = await openChanges();
		await edit({ 'notes.txt': '실험\n' });
		await commitLive({ 'notes.txt': '라이브\n' });
		const state = async () => [await tip(git), await tip(), await git('for-each-ref'), await git('status', '--porcelain'), await trial('status', '--porcelain')];
		const before = await state();
		const body = await changes();
		expect(codes(body)).toEqual(['conflict']);
		expect(body.blocks[0].message).toContain('notes.txt');
		expect(body.outside).toEqual(['notes.txt']);
		expect(await state()).toEqual(before);
	}, 60_000);

	it('장면 코드는 그 장면의 구간에만, 함께 쓰는 파일은 쓰는 장면 모두에 닿고 세대가 없으면 장면 폴더로 가린다', async () => {
		const { build, changes, edit } = await openChanges(
			deck(segment('a'), segment('b', 'b', { scene: 'chart' }), segment('c', 'c', { scene: 'quote' })),
			{ 'scenes/title/Scene.svelte': '<p>1</p>\n', 'scenes/chart/Scene.svelte': '<p>2</p>\n', 'scenes/shared/axis.ts': 'export {};\n' }
		);
		build.uses = { 'scenes/title/Scene.svelte': ['title'], 'scenes/shared/axis.ts': ['chart', 'title'] };
		await edit({ 'scenes/title/Scene.svelte': '<p>고침</p>\n' });
		expect(rows(await changes())).toEqual([['a', 'changed', 'code', false]]);
		await edit({ 'scenes/shared/axis.ts': 'export const axis = 1;\n' });
		const shared = await changes();
		expect(rows(shared)).toEqual([['a', 'changed', 'code', false], ['b', 'changed', 'code', false]]);
		expect(shared.outside).toEqual([]);
		build.broken = true;
		const guessed = await changes();
		expect(rows(guessed)).toEqual([['a', 'changed', 'code', false]]);
		expect(guessed.outside).toEqual(['scenes/shared/axis.ts']);
		expect(codes(guessed)).toEqual(['build']);
	}, 60_000);

	it('그림을 그린 두 세대를 싣고, 세대가 지금 파일의 것이 아니면 글이나 테마만 바뀐 실험도 막는다', async () => {
		const { build, changes, edit } = await openChanges({ ...deck(segment('a'), segment('b')), theme: 'paper' }, { 'themes/paper/theme.css': ':root{}\n' });
		const unread = [{ code: 'build', message: '실험의 컴포넌트를 아직 읽지 못해 어느 슬라이드가 바뀌는지 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.', waiting: true }];
		await edit({ [path]: format({ ...deck(segment('a', '실험'), segment('b')), theme: 'paper' }) });
		expect(await changes()).toMatchObject({ blocks: [], built: { now: 'gen-live', next: 'gen-paper' } });
		// 앞 세대로 그린 그림이 나오므로 바뀐 구간을 알아도 승인하게 두지 않는다.
		build.settled = false;
		expect((await changes()).blocks).toEqual(unread);
		await edit({ 'themes/paper/theme.css': ':root{color:red}\n' });
		const themed = await changes();
		expect(rows(themed)).toEqual([['a', 'changed', 'props,theme', false], ['b', 'changed', 'theme', false]]);
		expect(themed.blocks).toEqual(unread);
		build.settled = true;
		build.built = { now: 'gen-live', next: 'gen-red' };
		expect(await changes()).toMatchObject({ blocks: [], built: build.built });
		// 작업 공간을 열지 못하면 세대를 모른다. 장면이 그대로면 바뀐 구간은 아므로 막지 않는다.
		build.broken = true;
		expect(await changes()).toMatchObject({ blocks: [], built: { now: '', next: '' } });
	}, 60_000);

	it('장면이나 테마, 매체만 저장한 커밋도 커밋을 읽는 화면에 한 번 알린다', async () => {
		const { saves, edit, command } = await openChanges(undefined, { 'scenes/title/Scene.svelte': '<p>1</p>\n' });
		for (const file of ['scenes/title/Scene.svelte', 'themes/paper/theme.css', 'media/meta/aa.json', path]) {
			saves.length = 0;
			await edit({ [file]: file === path ? format(deck(segment('a', '실험'))) : '{}\n' });
			expect(saves, file).toEqual([name]);
		}
		saves.length = 0;
		expect((await command('save')).status).toBe(200);
		expect(saves).toEqual([]);
	}, 60_000);

	it('테마 폴더가 바뀌면 그 테마의 덱 전체에 닿고, 덱과 이어지지 않는 파일은 따로 싣는다', async () => {
		const { changes, edit } = await openChanges({ ...deck(segment('a')), theme: 'paper' }, { 'themes/paper/theme.css': ':root{}\n' });
		await edit({
			'themes/paper/theme.css': ':root{color:red}\n', 'themes/unused/theme.css': ':root{}\n',
			['docs/' + '메모'.normalize('NFD') + '.txt']: '한글 이름\n'
		});
		const body = await changes();
		expect(body.decks).toMatchObject([{ id: 'book', theme: true, segments: [{ id: 'a', causes: ['theme'] }] }]);
		expect(body.outside.map((file: string) => file.normalize('NFC'))).toEqual(['docs/메모.txt', 'themes/unused/theme.css']);
	}, 60_000);

	it('읽을 수 없는 덱과 링크, 서브모듈이 있어도 나머지를 보인다', async () => {
		const { changes, git, root, edit, tip } = await openChanges(undefined, { 'decks/broken/deck.json': '{' });
		await edit({
			'decks/article/deck.json': '<<<<<<<\n', 'decks/broken/deck.json': '{ ', [path]: format(deck(segment('a', '새 글'), segment('b'), segment('c')))
		});
		await symlink('../decks/book', join(root, 'decks/link'));
		await git('add', '-A');
		await git('update-index', '--add', '--cacheinfo', '160000,' + await tip(git) + ',vendor');
		await git('commit', '-qm', '링크와 서브모듈');
		const body = await changes();
		const canvas = { w: 1280, h: 720 };
		expect(body.decks.map((deck: Body['decks'][number]) => [deck.id, deck.canvas, deck.segments.length])).toEqual([
			['article', { now: canvas, next: null }, 0], ['book', { now: canvas, next: canvas }, 1], ['broken', { now: null, next: null }, 0]
		]);
		expect(body.outside).toEqual([]);
	}, 60_000);

	it('저장하지 않은 변경, 따라잡는 중과 빌드 실패를 막는 까닭으로 싣고 푸는 명령을 적는다', async () => {
		const { changes, build, put, work, command, commitLive, edit } = await openChanges();
		await put(work, { 'memo.txt': '쓰는 중' });
		build.failed = true;
		const body = await changes();
		expect(codes(body)).toEqual(['dirty', 'build']);
		expect(body.blocks[0].message).toContain('hub save');
		expect(body.blocks[1].message).toContain('hub status');
		build.failed = false;
		await edit({ 'memo.txt': '실험' });
		await commitLive({ 'memo.txt': '라이브' });
		expect((await command('catchup')).status).toBe(200);
		const paused = await changes();
		expect(codes(paused)).toEqual(['catchup']);
		expect(paused.blocks[0].message).toContain('hub catchup --abort');
	}, 60_000);

	it('읽기 전용 허브에서도 견주고, 승인할 수 없는 까닭을 싣는다', async () => {
		const { changes, git, dir, put } = await openChanges(undefined, {}, false);
		const manual = join(dir, 'manual');
		await git('worktree', 'add', '-q', '-b', 'manual', manual);
		await put(manual, { [path]: format(deck(segment('a', '직접 고침'), segment('b'), segment('c'))) });
		await gitIn(manual)('commit', '-qam', '직접 저장');
		const body = await changes(200, 'manual');
		expect(rows(body)).toEqual([['a', 'changed', 'props', false]]);
		expect(body.tag).toBe('');
		expect(codes(body)).toEqual(['readonly']);
		await changes(404, 'nowhere');
	}, 60_000);
});

describe('승인', () => {
	it('파일 편집자가 맡은 실험을 합치고, 합친 뒤에도 소유와 감시할 작업 사본을 그대로 둔다', async () => {
		const { edit, changes, post, tip, git, work, command, commitLive } = await openChanges();
		await edit({ [path]: format(deck(segment('a', '실험'), segment('b'), segment('c'))) });
		await commitLive({ 'memo.txt': '라이브만\n' });
		const { tag, head } = await changes();
		const landed = await post('land', tag);
		expect(landed).toMatchObject({ status: 200, body: { state: 'landed', commit: await tip(git) } });
		expect((await git('log', '-1', '--format=%P')).trim().split(' ')[1]).toBe(head);
		expect(await git('show', 'HEAD:' + path)).toContain('실험');
		expect(await tip()).toBe(head);
		expect(await changes()).toMatchObject({ owner: 'files', blocks: [], decks: [], outside: [] });
		expect((await command('status')).body).toMatchObject({ owner: 'files', root: work, dirty: false });
		await edit({ [path]: format(deck(segment('a', '이어서 고침'), segment('b'), segment('c'))) });
		expect(await tip()).not.toBe(head);
	}, 60_000);

	it('본 뒤에 실험이나 라이브에 저장이 하나 생기면 412이고 라이브는 그대로다', async () => {
		const { edit, changes, post, tip, git, commitLive, checked } = await openChanges();
		await edit({ [path]: format(deck(segment('a', '본 것'), segment('b'), segment('c'))) });
		const seen = await changes();
		await edit({ [path]: format(deck(segment('a', '보지 못한 것'), segment('b'), segment('c'))) });
		expect((await post('land', seen.tag)).status).toBe(412);
		expect(await tip(git)).toBe(seen.live);
		const again = await changes();
		await commitLive({ 'memo.txt': '라이브\n' });
		const live = await tip(git);
		expect((await post('land', again.tag)).status).toBe(412);
		expect(await tip(git)).toBe(live);
		expect(checked).toEqual([]);
	}, 60_000);

	it('줄이 겹치지 않아 자동으로 합쳐지는 구간도 양쪽에서 고쳤으면 태그가 맞아도 거절한다', async () => {
		const { edit, changes, post, tip, git, commitLive, checked } = await openChanges();
		const more = { notes: '노트', part: '묶음', source: '출처' };
		await commitLive({ [path]: format(deck(segment('a', 'a', more))) });
		await edit({ [path]: format(deck(segment('a', '실험', more))) });
		await commitLive({ [path]: format(deck(segment('a', 'a', { ...more, notes: '라이브의 노트' }))) });
		const { tag, live, blocks } = await changes();
		expect(blocks.map(({ code }: { code: string }) => code)).toContain('both');
		const refused = await post('land', tag);
		expect(refused).toMatchObject({ status: 409, body: { message: blocks[0].message } });
		expect(await tip(git)).toBe(live);
		expect(checked).toEqual([]);
	}, 60_000);

	const letters = (order: string) => deck(...[...order].map((id) => segment(id)));
	it.each([
		['실험이 지우고 라이브가 옮긴', 'abcde', 'acde', 'acdeb', 'removed'],
		['실험이 옮기고 라이브가 지운', 'abcde', 'acdeb', 'acde', 'moved'],
		['양쪽이 다른 자리로 옮긴', 'abcdefghij', 'acdefgbhij', 'acdbefghij', 'moved']
	])('%s 구간은 줄이 겹치지 않아도 막고 라이브를 그대로 둔다', async (_, before, next, now, kind) => {
		const { edit, changes, post, tip, git, commitLive, checked } = await openChanges(letters(before));
		await edit({ [path]: format(letters(next)) });
		await commitLive({ [path]: format(letters(now)) });
		const body = await changes();
		expect(rows(body)).toEqual([['b', kind, '', true]]);
		expect(codes(body)).toEqual(['both']);
		expect(await post('land', body.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		expect(await tip(git)).toBe(body.live);
		expect(checked).toEqual([]);
	}, 60_000);

	it('한쪽만 옮긴 구간과 양쪽이 같은 값으로 고친 구간은 막지 않고, 보인 대로 합친다', async () => {
		const { edit, changes, post, git, commitLive } = await openChanges(letters('abcdefgh'));
		const text = (order: string, texts: Record<string, string>) => format(deck(...[...order].map((id) => segment(id, texts[id]))));
		await edit({ [path]: text('acdefghb', { d: '함께' }) });
		await commitLive({ [path]: text('abcdefgh', { d: '함께', f: '라이브' }) });
		const body = await changes();
		expect(rows(body)).toEqual([['b', 'moved', '', false]]);
		expect(codes(body)).toEqual([]);
		expect((await post('land', body.tag)).status).toBe(200);
		expect(await git('show', 'HEAD:' + path)).toBe(text('acdefghb', { d: '함께', f: '라이브' }));
	}, 60_000);

	it('이름을 바꾼 덱에 라이브의 변경이 따라 들어가면 막는다', async () => {
		const { edit, changes, post, tip, git, commitLive, work } = await openChanges(letters('abcdefgh'));
		await rm(join(work, path));
		await edit({ 'decks/novel/deck.json': format({ ...letters('abcdefgh'), id: 'novel' }) });
		await commitLive({ [path]: format(letters('abdefgh')) });
		const body = await changes();
		expect(codes(body)).toEqual(['conflict']);
		expect(body.blocks[0].message).toContain('decks/novel/deck.json');
		expect(await post('land', body.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	it('줄이 겹치지 않아도 합친 덱을 읽을 수 없으면 막는다', async () => {
		const text = (...lines: string[]) => format(letters('')).replace('"segments": []', () => '"segments": [\n\n' + lines.join('\n') + '\n]');
		const [a, b] = ['a', 'b'].map((id) => JSON.stringify(segment(id)));
		const { edit, changes, post, tip, git, commitLive } = await openChanges(undefined, { [path]: text(a, '') });
		await edit({ [path]: text(a, '', ',', b) });
		await commitLive({ [path]: text('') });
		const body = await changes();
		expect(rows(body)).toEqual([['b', 'added', '', false]]);
		expect(codes(body)).toEqual(['conflict']);
		expect(await post('land', body.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	const lined = (first: string, last: string) => '<!--' + first + '-->\n' + '<p>1</p>\n'.repeat(8) + '<!--' + last + '-->\n';
	const [code, axis, theme] = ['scenes/title/Scene.svelte', 'scenes/shared/axis.ts', 'themes/paper/theme.css'];
	const drawn = deck(segment('a'), segment('b', 'b', { scene: 'chart' }));
	it.each([
		['같은 장면 파일', { [code]: lined('실험', '1') }, { [code]: lined('1', '라이브') }, [['a', 'changed', 'code', true]]],
		['한 장면이 쓰는 다른 파일', { [code]: lined('실험', '1') }, { [axis]: '2;\n' }, [['a', 'changed', 'code', true]]],
		['한 테마의 다른 파일', { [theme]: ':root{color:red}\n' }, { 'themes/paper/more.css': 'p{}\n' },
			[['a', 'changed', 'theme', true], ['b', 'changed', 'theme', true]]]
	])('%s을 양쪽에서 다르게 고쳤으면 줄이 겹치지 않아도 그 구간을 막는다', async (_, next, now, expected) => {
		const { edit, changes, post, tip, git, commitLive, build, checked } = await openChanges(
			{ ...drawn, theme: 'paper' }, { [code]: lined('1', '1'), [axis]: '1;\n', [theme]: ':root{}\n' }
		);
		build.uses = { [code]: ['title'], [axis]: ['title'] };
		await edit(next);
		await commitLive(now);
		const body = await changes();
		expect(rows(body)).toEqual(expected);
		expect(codes(body)).toEqual(['both']);
		expect(await post('land', body.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		expect(await tip(git)).toBe(body.live);
		expect(checked).toEqual([]);
	}, 60_000);

	it('라이브만 고친 장면과 양쪽이 같은 내용으로 고친 장면은 막지 않는다', async () => {
		const { edit, changes, post, git, commitLive, build } = await openChanges(drawn, { [code]: lined('1', '1'), 'scenes/chart/Scene.svelte': '1\n' });
		build.uses = { [code]: ['title'], 'scenes/chart/Scene.svelte': ['chart'] };
		const next = format(deck(segment('a', '실험'), segment('b', 'b', { scene: 'chart' })));
		await edit({ [path]: next, 'scenes/chart/Scene.svelte': '함께\n' });
		await commitLive({ [code]: lined('1', '라이브'), 'scenes/chart/Scene.svelte': '함께\n' });
		const body = await changes();
		expect(rows(body)).toEqual([['a', 'changed', 'props', false]]);
		expect(codes(body)).toEqual([]);
		expect(body.outside).toEqual([]);
		expect((await post('land', body.tag)).status).toBe(200);
		expect([shown(await git('show', 'HEAD:' + path)), await git('show', 'HEAD:' + code)]).toEqual([next, lined('1', '라이브')]);
	}, 60_000);

	it('장면을 열지 못했거나 빌드가 깨졌으면 목록에서 막고, 목록을 본 뒤에 그렇게 돼도 같은 까닭으로 승인을 거절한다', async () => {
		const { edit, changes, post, tip, git, commitLive, build, checked } = await openChanges(drawn, { [axis]: lined('1', '1') });
		build.uses = { [axis]: ['title'] };
		await edit({ [axis]: lined('실험', '1') });
		await commitLive({ [axis]: lined('1', '라이브') });
		const seen = await changes();
		expect(codes(seen)).toEqual(['both']);
		const unopened = '실험의 컴포넌트를 아직 읽지 못해 어느 슬라이드가 바뀌는지 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.';
		for (const [state, text] of [
			[{ broken: true }, unopened], [{ settled: false }, unopened], [{ failed: true }, '실험의 마지막 빌드가 실패했습니다.']
		] as const) {
			Object.assign(build, { broken: false, settled: true, failed: false, ...state });
			const body = await changes();
			expect(codes(body)[0]).toBe('build');
			expect(body.blocks[0].message).toContain(text);
			expect(body.blocks[0].waiting).toBe(text === unopened || undefined);
			expect(body.tag).toBe(seen.tag);
			expect(await post('land', seen.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		}
		expect(await tip(git)).toBe(seen.live);
		expect(checked).toEqual([]);
	}, 60_000);

	it('글만 고친 실험은 작업 공간을 열지 않고 합친다', async () => {
		const { edit, changes, post, build, commitLive } = await openChanges();
		await edit({ [path]: format(deck(segment('a', '실험'), segment('b'), segment('c'))) });
		await commitLive({ 'memo.txt': '라이브\n' });
		const { tag } = await changes();
		expect(build.asked).toEqual([[]]);
		build.broken = true;
		expect((await post('land', tag)).status).toBe(200);
		expect(build.asked).toHaveLength(1);
	}, 60_000);

	it('실험이 자리만 옮긴 구간을 라이브에서 고쳤으면 그림에 없다고 알리고, 라이브의 글을 새 자리에 둔다', async () => {
		const long = (title: string) => segment('a', title, {
			notes: '노트', source: '출처', beats: [{ at: 0.5, notes: '첫 멈춤' }, { at: 1, notes: '끝' }]
		});
		const [b, ...rest] = ['b', 'c', 'd'].map((id) => segment(id));
		const { edit, changes, post, git, commitLive } = await openChanges(deck(long('처음 글'), b, ...rest));
		await edit({ [path]: format(deck(b, long('처음 글'), ...rest)) });
		await commitLive({ [path]: format(deck(long('라이브가 고친 글'), b, ...rest)) });
		const body = await changes();
		expect(body.blocks).toEqual([]);
		expect(body.decks[0].segments).toMatchObject([{
			id: 'a', kind: 'moved', moved: true, causes: [], both: false, behind: true,
			now: { number: 1, segment: { props: { title: '라이브가 고친 글' } } },
			next: { number: 2, first: 1, segment: { props: { title: '처음 글' } } }
		}]);
		expect((await post('land', body.tag)).status).toBe(200);
		expect(await git('show', 'HEAD:' + path)).toBe(format(deck(b, long('라이브가 고친 글'), ...rest)));
	}, 60_000);

	it.each([
		['원본을 라이브에서 지웠으면 새 구간으로 싣고 보인 대로 합친다', 'abcdf', 'added', false],
		['원본이 라이브에 있으면 합친 덱에 두 번 들어가므로 막는다', 'abcdef', 'changed', true]
	])('실험이 같은 id로 베껴 고친 구간은, %s', async (_, now, kind, both) => {
		const { edit, changes, post, git, tip, commitLive } = await openChanges(letters('abcdef'));
		const copied = segment('e', '베껴서 고친 글');
		await edit({ [path]: format(deck(copied, ...letters('abcdef').segments)) });
		await commitLive({ [path]: format(letters(now)), 'memo.txt': '라이브\n' });
		const body = await changes();
		expect(rows(body)).toEqual([['e', kind, both ? 'props' : '', both]]);
		expect(body.decks[0].segments[0]).toMatchObject({ behind: false, next: { number: 1, first: 0, segment: copied } });
		expect(codes(body)).toEqual(both ? ['both'] : []);
		expect((await post('land', body.tag)).status).toBe(both ? 409 : 200);
		if (both) expect(await tip(git)).toBe(body.live);
		else expect(await git('show', 'HEAD:' + path)).toBe(format(deck(copied, ...letters('abcdf').segments)));
	}, 60_000);

	it.each([
		['구간의 장면', { [code]: lined('실험', '1') }, { segments: [segment('a', 'a', { scene: 'chart' })] }, code],
		['덱의 테마', { [theme]: ':root{color:red}\n' }, { theme: 'dark' }, theme]
	])('라이브가 갈아 끼운 것이 %s이면, 실험이 고친 옛 파일은 구간에 닿지 않는다', async (_, next, swapped, file) => {
		const first = { ...deck(segment('a')), theme: 'paper' };
		const { edit, changes, post, git, commitLive, build } = await openChanges(first, { [code]: lined('1', '1'), [theme]: ':root{}\n' });
		build.uses = { [code]: ['title'] };
		await edit(next);
		await commitLive({ [path]: format({ ...first, ...swapped }) });
		const body = await changes();
		expect(body).toMatchObject({ blocks: [], decks: [], outside: [file] });
		expect((await post('land', body.tag)).status).toBe(200);
		expect(await git('show', 'HEAD:' + path)).toBe(format({ ...first, ...swapped }));
	}, 60_000);

	it('공통 조상이 둘인 이력에서도 보인 대로 합쳐지는 실험은 막지 않는다', async () => {
		const { edit, changes, post, git, trial, tip, commitLive } = await openChanges();
		const titled = (title: string) => format(deck(segment('a', title), segment('b'), segment('c')));
		await edit({ [path]: titled('실험 1') });
		const first = await tip();
		await commitLive({ 'memo.txt': '라이브\n' });
		const live = await tip(git);
		await git('merge', '-q', '--no-ff', '-m', '다른 기기의 합치기', first);
		await trial('merge', '-q', '--no-ff', '-m', '다른 기기의 따라잡기', live);
		await edit({ [path]: titled('실험 2') });
		expect((await git('merge-base', '--all', 'main', name)).trim().split('\n')).toHaveLength(2);
		const body = await changes();
		expect(body.blocks).toEqual([]);
		expect(rows(body)).toEqual([['a', 'changed', 'props', false]]);
		expect((await post('land', body.tag)).status).toBe(200);
		expect(shown(await git('show', 'HEAD:' + path))).toBe(titled('실험 2'));
	}, 60_000);

	it('공통 조상이 둘이고 그 둘이 같은 줄을 다르게 고쳤으면, 고친 자리를 견줄 덱이 없으므로 반영처럼 막는다', async () => {
		const { edit, changes, post, git, trial, tip, commitLive, put, work } = await openChanges();
		const titled = (...titles: string[]) => format(deck(...['a', 'b', 'c'].map((id, at) => segment(id, titles[at]))));
		await edit({ [path]: titled('실험 1', 'b', 'c') });
		const first = await tip();
		await commitLive({ [path]: titled('라이브 1', 'b', 'c') });
		const live = await tip(git);
		// 두 쪽이 서로를 합치고 충돌을 같은 글로 푼 뒤에는 다른 구간만 고친다.
		await git('merge', '-q', '--no-ff', '--no-commit', first).catch(() => '');
		await commitLive({ [path]: titled('함께 정함', 'b', 'c') });
		await trial('merge', '-q', '--no-ff', '--no-commit', live).catch(() => '');
		await put(work, { [path]: titled('함께 정함', 'b', 'c') });
		await trial('add', '-A');
		await trial('commit', '-qm', '따라잡기');
		await commitLive({ [path]: titled('함께 정함', 'b', '라이브 2') });
		await edit({ [path]: titled('함께 정함', '실험 2', 'c') });
		expect((await git('merge-base', '--all', 'main', name)).trim().split('\n')).toHaveLength(2);
		const body = await changes();
		expect(codes(body)).toEqual(['conflict']);
		expect(body.blocks[0].message).toContain('(' + path + ')');
		expect((await post('land', body.tag)).status).toBe(409);
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	it('라이브와 공통 커밋이 없으면 따라잡으라고 하지 않고 새 실험으로 옮기라고 한다', async () => {
		const { edit, changes, post, git, trial, tip } = await openChanges();
		await edit({ [path]: format(deck(segment('a', '실험'), segment('b'), segment('c'))) });
		await trial('reset', '-q', '--soft', (await trial('commit-tree', '-m', '앞 이력이 없는 사본', 'HEAD^{tree}')).trim());
		const body = await changes();
		expect(rows(body)).toEqual([['a', 'added', '', true]]);
		expect(body.blocks).toEqual([{ code: 'conflict', message: '실험과 라이브의 공통 커밋이 없어 합칠 수 없습니다. 필요한 파일을 새 실험으로 옮기세요.' }]);
		expect((await post('land', body.tag)).status).toBe(409);
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	it('이름을 바꾼 폴더에 라이브가 더한 파일은 새 폴더로 따라가고, 같은 파일을 다르게 고친 충돌에는 새 폴더의 파일을 적는다', async () => {
		const request = (text: string) => JSON.stringify({ text, place: '두 쪽이 함께 가진 요청' }, null, 2) + '\n';
		const { edit, changes, post, git, tip, commitLive, work } = await openChanges(undefined, { 'decks/book/requests/zero.json': request('처음') });
		await rm(join(work, 'decks/book'), { recursive: true });
		await edit({ 'decks/novel/deck.json': format({ ...letters('abc'), id: 'novel' }), 'decks/novel/requests/zero.json': request('실험') });
		await commitLive({ 'decks/book/requests/one.json': '{}\n' });
		const followed = await changes();
		expect(codes(followed)).toEqual([]);
		expect(followed.outside).toContain('decks/novel/requests/one.json');
		await commitLive({ 'decks/book/requests/zero.json': request('라이브') });
		const body = await changes();
		expect(codes(body)).toEqual(['conflict']);
		expect(body.blocks[0].message).toMatch(/^라이브와 실험의 변경이 겹쳐 자동으로 합칠 수 없습니다\(decks\/novel\/requests\/zero\.json\)\. 실험 폴더에서 hub catchup으로/);
		expect((await post('land', body.tag)).status).toBe(409);
		expect(await tip(git)).toBe(body.live);
		await commitLive({ 'decks/book/requests/zero.json': request('처음') });
		expect((await post('land', (await changes()).tag)).status).toBe(200);
		expect((await git('ls-tree', '-r', '--name-only', 'main', 'decks')).trim().split('\n'))
			.toEqual(['decks/article/deck.json', 'decks/novel/deck.json', 'decks/novel/requests/one.json', 'decks/novel/requests/zero.json']);
	}, 60_000);

	it('실험에서는 읽을 수 없는 덱이 합친 결과에서 달라지면, 보일 화면이 없으므로 막는다', async () => {
		const chart = 'scenes/chart/Scene.svelte';
		const { edit, changes, post, git, tip, commitLive, build } = await openChanges(undefined, { [path]: '{', [code]: '1\n', [chart]: '1\n' });
		build.uses = { [code]: ['title'], [chart]: ['chart'] };
		await edit({ [chart]: '2\n' });
		await commitLive({ [path]: format(deck(segment('a'))) });
		expect(await changes()).toMatchObject({ blocks: [], decks: [], outside: [chart] });
		await edit({ [code]: '2\n' });
		const body = await changes();
		expect(codes(body)).toEqual(['conflict']);
		expect(body.blocks[0].message).toContain('(' + path + ')');
		expect(body.decks).toMatchObject([{ id: 'book', canvas: { next: null }, segments: [] }]);
		expect((await post('land', body.tag)).status).toBe(409);
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	it('줄이 떨어진 덱 전체 글자를 양쪽에서 다르게 고쳤으면 덱을 막고, 다른 설정이면 막지 않는다', async () => {
		const typed = (more: object, type: object) => format({ ...letters('ab'), ...more, type });
		const type = { scale: 1, title: { font: 'sans', weight: 700 }, body: { font: 'sans', weight: 400 } };
		const { edit, changes, post, tip, git, commitLive } = await openChanges(undefined, { [path]: typed({}, type) });
		await edit({ [path]: typed({}, { ...type, scale: 1.2 }) });
		await commitLive({ [path]: typed({ title: '라이브' }, type) });
		expect(await changes()).toMatchObject({ blocks: [], decks: [{ settings: ['type'], both: false }] });
		await commitLive({ [path]: typed({}, { ...type, body: { ...type.body, weight: 500 } }) });
		const body = await changes();
		expect(body.decks).toMatchObject([{ settings: ['type'], both: true, segments: [] }]);
		expect(body.blocks).toEqual([{ code: 'both', message: '라이브에서도 고친 곳이 있어 합칠 수 없습니다(「책」 덱 설정). 실험 폴더에서 hub catchup으로 라이브를 받아 어느 쪽을 쓸지 정하세요.' }]);
		expect(await post('land', body.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	it('노트를 다른 멈춤점으로 옮긴 구간을 라이브에서도 고쳤으면 거절한다', async () => {
		const beats = (...notes: (string | undefined)[]) => ({ beats: [{ at: 0.5, notes: notes[0] }, { at: 1, notes: notes[1] }] });
		const { edit, changes, post, tip, git, commitLive } = await openChanges(deck(segment('a', 'a', beats('말')), segment('b')));
		await edit({ [path]: format(deck(segment('a', 'a', beats(undefined, '말')), segment('b'))) });
		await commitLive({ [path]: format(deck(segment('a', '라이브', beats('말')), segment('b'))) });
		const body = await changes();
		expect(rows(body)).toEqual([['a', 'changed', 'notes', true]]);
		expect(await post('land', body.tag)).toMatchObject({ status: 409, body: { message: body.blocks[0].message } });
		expect(await tip(git)).toBe(body.live);
	}, 60_000);

	it('저장하지 않은 변경, 겹친 줄과 검사 거절의 까닭을 알리고 라이브를 그대로 둔다', async () => {
		const { edit, changes, post, tip, git, commitLive, landing, put, work } = await openChanges();
		await edit({ 'memo.txt': '실험\n' });
		await put(work, { 'memo.txt': '쓰는 중\n' });
		const dirty = await changes();
		expect(await post('land', dirty.tag)).toMatchObject({ status: 409, body: { message: dirty.blocks[0].message } });
		await edit({ 'memo.txt': '실험\n' });
		landing.ok = false;
		const rejected = await post('land', (await changes()).tag);
		expect(rejected.status).toBe(422);
		expect(rejected.body.message.split('\n')).toEqual(['합친 내용이 검사를 통과하지 못했습니다. 라이브는 그대로입니다.', '덱 book · 1번 「a」 · 읽지 못했다']);
		await commitLive({ 'memo.txt': '라이브\n' });
		const live = await tip(git);
		const crossed = await post('land', (await changes()).tag);
		expect(crossed.status).toBe(409);
		expect(crossed.body.message).toContain('hub catchup');
		expect(await tip(git)).toBe(live);
	}, 60_000);

	it('라이브를 옮긴 뒤에 끝을 확인하지 못하면 거절이 아니라 결과를 모른다고 답한다', async () => {
		const { edit, changes, post, tip, git, landing, root, put } = await openChanges();
		await edit({ 'memo.txt': '실험\n' });
		const { tag, live } = await changes();
		landing.external = true;
		landing.after = () => put(root, { 'memo.txt': '합친 직후의 편집\n' });
		expect((await post('land', tag)).status).toBe(503);
		expect(await tip(git)).not.toBe(live);
	}, 60_000);

	it('파일 편집자가 맡은 실험에서 합치기 말고는 모두 거절한다', async () => {
		const { changes, post, edit, tip } = await openChanges();
		await edit({ 'memo.txt': '실험\n' });
		const { tag, head } = await changes();
		const id = '0'.repeat(64);
		for (const [action, args] of [
			['catchup', {}], ['finish', {}], ['abort', {}], ['preview', {}],
			['resolve', { item: id, choice: 'ours' }], ['drop', { token: id, remote: null }]
		] as const) expect((await post(action, tag, args)).status, action).toBe(403);
		expect(await tip()).toBe(head);
	}, 60_000);
});

describe('돌려보내기', () => {
	const note = (id: string, text: string, beat: number | null = null, book = 'book') => ({ deck: book, segment: id, beat, text });
	const numbered = (...segments: Parameters<typeof deck>) => ({ ...deck(...segments), pageFrame: true });
	const original = numbered(segment('a'), segment('b'), segment('c'));

	it.each([
		['요청 파일', { 'decks/book/requests/one.json': '{}\n' }],
		['다른 구간', { [path]: format(numbered(segment('a'), segment('b', '새 글'), segment('c'))) }],
		['뒤에 덧붙인 구간', { [path]: format(numbered(...original.segments, segment('d'))) }],
		['들어오는 전환', { [path]: format(numbered(segment('a', 'a', { enter: { kind: 'fade', dur: 600 } }), segment('b'), segment('c'))) }]
	] as const)('라이브에서 %s만 바뀌면 참고의 원래 판과 다른 메모를 실험에 함께 남긴다', async (_, files) => {
		const { edit, commitLive, changes, back, build, tip, git, requests, notices } = await openChanges(original);
		await edit({ [path]: format(numbered(segment('a', '실험'), segment('b'), segment('c'))) });
		build.built = { now: 'a'.repeat(16), next: 'b'.repeat(16) };
		const region = { x: 20, y: 40, w: 80, h: 60 };
		const reference = { segment: 'a', revision: await tip(git), canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }] };
		const point = { ...note('a', '①을 ②처럼'), marks: [{ n: 1, region }], revision: await tip(), generation: build.built.next,
			reference: { ...reference, generation: build.built.now } };
		const shown = (await changes()).decks[0].segments[0];
		expect(shown.now.picture).toMatch(/^[0-9a-f]{64}$/);
		expect(shown.next.picture).toMatch(/^[0-9a-f]{64}$/);
		expect(shown.next.picture).not.toBe(shown.now.picture);
		await commitLive(files);
		const live = await tip(git);
		expect((await changes()).decks[0].segments[0]).toMatchObject({ now: { picture: shown.now.picture }, next: { picture: shown.next.picture } });
		expect(await back([note('b', '글'), point])).toMatchObject({ status: 201, body: { parent: point.revision } });
		expect(await requests()).toEqual(expect.arrayContaining([
			expect.objectContaining({ text: point.text, target: { segment: 'a', marks: point.marks, reference } }),
			expect.objectContaining({ text: '글', target: { segment: 'b' } })
		]));
		expect(notices).toHaveLength(2);
		expect(await tip(git)).toBe(live);
		expect(await git('status', '--porcelain')).toBe('');
	}, 60_000);

	it('라이브의 조상이 아닌 판이나 달라진 참고 그림을 섞으면 실험과 라이브 모두 건드리지 않는다', async () => {
		const { edit, commitLive, back, build, tip, git, requests, notices } = await openChanges(original);
		build.built = { now: 'a'.repeat(16), next: 'b'.repeat(16) };
		const region = { x: 20, y: 40, w: 80, h: 60 };
		const reference = { segment: 'a', revision: await tip(git), generation: build.built.now, canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }] };
		// 그림은 같아도 실험 쪽에서만 만든 판은 라이브의 조상이 아니다. 실험 쪽의 대조 결과를 참고에 쓰면 안 된다.
		await edit({ 'memo.txt': '실험만\n' });
		const point = { ...note('a', '①을 ②처럼'), marks: [{ n: 1, region }], revision: await tip(), generation: build.built.next };
		await edit({ 'memo.txt': '실험의 다음 판\n' });
		const before = await tip();
		/** 글을 먼저 보냈어도 함께 거절하고, 실제로 바뀐 참고가 있는 차례만 알린다. */
		async function refused(target: typeof reference) {
			const live = await tip(git);
			const marked = { ...point, reference: target };
			expect(await back([note('b', '글'), marked])).toMatchObject({
				status: 409, body: { gone: [{ deck: 'book', segment: 'a', index: 1 }] }
			});
			expect(await tip()).toBe(before);
			expect(await tip(git)).toBe(live);
			expect(await requests()).toEqual([]);
			expect(notices).toEqual([]);
		}
		await commitLive({ 'memo.txt': '라이브만\n' });
		await refused({ ...reference, revision: point.revision });
		await refused({ ...reference, revision: 'f'.repeat(40) });
		await refused({ ...reference, generation: point.generation });
		await commitLive({ [path]: format(numbered(segment('d'), ...original.segments)) });
		await refused(reference);
		await commitLive({ [path]: format(numbered(segment('a', '새 제목'), segment('b'), segment('c'))) });
		await refused(reference);
	}, 60_000);

	it('실험과 라이브의 실제 판에서 표시를 대조하고 무관한 구간의 수정 뒤에도 한 번에 남긴다', async () => {
		const { edit, back, build, tip, git, requests, notices } = await openChanges();
		const title = segment('a', '수정', { beats: [{ at: 0.5 }] });
		await edit({ [path]: format(deck(title, segment('b'))) });
		build.built = { now: 'a'.repeat(16), next: 'b'.repeat(16) };
		const region = { x: 20, y: 40, w: 80, h: 60 };
		const marks = [{ n: 1, region, object: { name: '수정', from: '/title' } }];
		const reference = { segment: 'a', revision: await tip(git), canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }] };
		const point = { ...note('a', '①을 ②처럼', 0.5), marks, revision: await tip(), generation: build.built.next,
			reference: { ...reference, generation: build.built.now } };
		await edit({ [path]: format(deck(title, segment('b', '다른 구간'))) });
		const before = await tip();
		for (const bad of [{ generation: build.built.now }, { beat: 0.8 }, { reference: { ...point.reference, beat: 0.5 } },
			{ reference: { ...point.reference, revision: point.revision } }, { reference: { ...point.reference, canvas: { w: 1280, h: 800 } } }]) {
			expect(await back([note('a', '글'), { ...point, ...bad }])).toMatchObject({ status: 409, body: { gone: [{ deck: 'book', segment: 'a', index: 1 }] } });
			expect(await tip()).toBe(before);
			expect(await requests()).toEqual([]);
			expect(notices).toEqual([]);
		}
		expect(await back([note('b', '글'), point])).toMatchObject({ status: 201, body: { parent: before } });
		expect(await requests()).toEqual(expect.arrayContaining([
			expect.objectContaining({ text: point.text, target: { segment: 'a', beat: 0.5, marks, reference } }),
			expect.objectContaining({ text: '글', target: { segment: 'b' } })
		]));
		expect(notices).toHaveLength(2);
	}, 60_000);

	it('표시한 구간의 값이나 존재가 달라지면 이웃 구간의 글까지 남기지 않는다', async () => {
		const { edit, back, tip, requests, build } = await openChanges();
		build.built.next = 'b'.repeat(16);
		const point = { ...note('a', '①을 줄여 주세요'), revision: await tip(), generation: build.built.next,
			marks: [{ n: 1, region: { x: 4, y: 7, w: 32, h: 45 } }] };
		for (const next of [deck(segment('a', '달라진 제목'), segment('b')), deck(segment('b'))]) {
			await edit({ [path]: format(next) });
			const before = await tip();
			expect(await back([note('b', '글'), point])).toMatchObject({ status: 409, body: { gone: [{ deck: 'book', segment: 'a', index: 1 }] } });
			expect(await tip()).toBe(before);
			expect(await requests()).toEqual([]);
		}
	}, 60_000);

	it('빌드가 깨지고 저장하지 않은 편집이 있는 실험에도 요청을 한 커밋으로 쓰고, 다음 저장이 되돌리지 않는다', async () => {
		const { edit, back, put, work, trial, tip, requests, build, command, validated, notices, commitLive } = await openChanges();
		await commitLive({ 'memo.txt': '실험은 라이브의 변경을 몰라도 된다\n' });
		await edit({ [path]: format(deck(segment('a', '실험', { beats: [{ at: 0.5 }, { at: 1 }] }), segment('b'), segment('c'))) });
		await put(work, { 'scenes/title/Scene.svelte': '<p>{깨진 장면' });
		build.failed = true;
		const before = await tip();
		const { status, body } = await back([note('a', '첫 화면의 제목을 줄여 주세요'), note('a', '여기서 멈추지 마세요', 0.5), note('b', '「b」를\n두 줄로')]);
		expect(status, JSON.stringify(body)).toBe(201);
		// 저장하지 않은 편집을 먼저 커밋했다. 요청은 그 위에 더했으므로 화면이 본 커밋 바로 위가 아니다.
		const parent = (await trial('rev-parse', 'HEAD^')).trim();
		expect(body).toEqual({ commit: await tip(), parent, requests: [expect.any(String), expect.any(String), expect.any(String)] });
		expect(parent).not.toBe(before);
		expect((await trial('log', '--format=%s', before + '..HEAD')).trim().split('\n')).toEqual(['요청 3개 등록', expect.any(String)]);
		expect((await trial('diff', '--name-status', 'HEAD^', 'HEAD')).trim().split('\n').sort())
			.toEqual(body.requests.map((id: string) => 'A\tdecks/book/requests/' + id + '.json').sort());
		const written = await requests();
		expect(written.map(({ target, text, status }) => ({ target, text, status }))).toEqual(expect.arrayContaining([
			{ target: { segment: 'a' }, text: '첫 화면의 제목을 줄여 주세요', status: 'open' },
			{ target: { segment: 'a', beat: 0.5 }, text: '여기서 멈추지 마세요', status: 'open' },
			{ target: { segment: 'b' }, text: '「b」를\n두 줄로', status: 'open' }
		]));
		expect(notices.map(({ id }) => id).sort()).toEqual([...body.requests].sort());
		expect(validated).toEqual([]);
		expect(await trial('status', '--porcelain')).toBe('');
		expect((await command('save')).body).toMatchObject({ commit: body.commit });
		expect(await requests()).toHaveLength(3);
		expect((await command('status')).body).toMatchObject({ dirty: false });
	}, 60_000);

	it('명령이 읽은 커밋 뒤에 요청이 들어와도 그 명령의 저장을 거절하지 않는다', async () => {
		const { back, command, put, work, trial, root } = await openChanges();
		const seen = await commandCheckout(work, process.env);
		await put(work, { 'memo.txt': '쓰는 중' });
		await put(root, { 'live.txt': '라이브의 외부 변경' });
		expect((await back([note('a', '고쳐 주세요')])).status).toBe(201);
		await put(work, { 'memo.txt': '다 썼다' });
		expect(await command('save', { checkout: seen?.checkout })).toMatchObject({ status: 200 });
		expect(await trial('show', 'HEAD:memo.txt')).toBe('다 썼다');
	}, 60_000);

	it('실험에서 지워진 구간은 앞 구간을, 앞이 없으면 뒤 구간을 가리키고 없어진 멈춤점은 도착을 가리킨다', async () => {
		const { edit, back, requests, tip } = await openChanges(deck(segment('a', '첫째'), segment('b', '둘째'), segment('c', '셋째', { beats: [{ at: 1 }] })));
		await edit({ [path]: format(deck(segment('c', '셋째'))) });
		const parent = await tip();
		expect(await back([note('b', '왜 지웠나요', 1), note('c', '멈춤점에 대한 글', 1)])).toMatchObject({ status: 201, body: { parent } });
		expect((await requests()).map(({ target, text }) => ({ target, text }))).toEqual(expect.arrayContaining([
			{ target: { segment: 'c' }, text: '삭제된 슬라이드 「둘째」(b)에 대한 요청입니다.\n\n왜 지웠나요' },
			{ target: { segment: 'c' }, text: '실험에서 없어진 장면에 대한 요청입니다.\n\n멈춤점에 대한 글' }
		]));
	}, 60_000);

	it('하나라도 가리킬 곳이 없으면 아무것도 쓰지 않고 어느 구간인지 알린다', async () => {
		const { edit, back, requests, tip, work } = await openChanges(undefined, { 'decks/gone/deck.json': format({ ...deck(segment('x')), id: 'gone' }) });
		await edit({ 'decks/article/deck.json': '<<<<<<<\n' });
		await rm(join(work, 'decks/gone'), { recursive: true });
		await edit({});
		const before = await tip();
		const { status, body } = await back([note('a', '남길 글'), note('z', '읽을 수 없는 덱', null, 'article'), note('nowhere', '모르는 구간'), note('x', '지운 덱', null, 'gone')]);
		expect(status).toBe(409);
		expect(body.gone).toEqual([{ deck: 'article', segment: 'z' }, { deck: 'book', segment: 'nowhere' }, { deck: 'gone', segment: 'x' }]);
		expect(body.message).toContain('쓴 글은 저장하지 않았습니다');
		expect(await requests()).toEqual([]);
		expect(await tip()).toBe(before);
	}, 60_000);

	it('저장이 막혔거나 따라잡는 중이면 까닭을 알리고 아무것도 쓰지 않는다', async () => {
		const { back, requests, tip, trial, put, work, edit, commitLive, command } = await openChanges();
		await put(work, { 'memo.txt': '스테이징\n' });
		await trial('add', 'memo.txt');
		const before = await tip();
		const staged = await back([note('a', '남길 글')]);
		expect(staged.status).toBe(409);
		expect(staged.body.message).toContain('스테이징');
		expect([await tip(), await requests()]).toEqual([before, []]);
		await trial('reset', '-q');
		await edit({ 'memo.txt': '실험\n' });
		await commitLive({ 'memo.txt': '라이브\n' });
		expect((await command('catchup')).status).toBe(200);
		const paused = await back([note('a', '남길 글')]);
		expect(paused).toMatchObject({ status: 409, body: { message: expect.stringContaining('라이브 변경을 가져오는 중') } });
		expect(await requests()).toEqual([]);
	}, 60_000);

	it('허브가 맡은 실험에서는 요청 파일만 한 커밋에 더하고 다른 구간의 저장과 이어진다', async () => {
		const { changes, post, back, requests, trial, put, work, validated } = await openChanges();
		expect((await post('take', (await changes()).tag)).status).toBe(200);
		const first = await back([note('a', '하나'), note('c', '둘')]);
		expect(first.status, JSON.stringify(first.body)).toBe(201);
		expect(await trial('log', '-1', '--format=%s')).toBe('요청 2개 등록\n');
		expect(await requests()).toHaveLength(2);
		expect(validated).toEqual([]);
		await put(work, { 'memo.txt': '허브 밖의 편집\n' });
		const dirty = await back([note('a', '셋')]);
		expect(dirty.status).toBe(409);
		expect(await requests()).toHaveLength(2);
	}, 60_000);

	it('다른 출처, 잘못된 꼴과 관리하지 않는 작업 공간을 거절한다', async () => {
		const { back, tip } = await openChanges();
		const before = await tip();
		expect((await back([note('a', '글')], { origin: 'https://elsewhere.example' })).status).toBe(403);
		expect((await back([note('a', '글')], { 'content-type': 'text/plain' })).status).toBe(415);
		expect((await back([])).status).toBe(400);
		expect((await back('{"notes":[{"deck":"book","segment":"a","beat":null,"text":"하나","text":"둘"}]}')).status).toBe(400);
		expect((await back([note('a', '글'.repeat(200_000))])).status).toBe(413);
		expect((await back([note('a', '글')], {}, 'nowhere')).status).toBe(403);
		expect(await tip()).toBe(before);
	}, 60_000);
});

describe('요청 파일만 더하거나 바꾸는 저장', () => {
	const one = 'decks/book/requests/one.json';
	/** 실험의 지금 커밋 위에 허브가 만든 파일 하나만 놓는다 */
	const putOn = ({ root, tip }: Awaited<ReturnType<typeof openChanges>>) => async (file: string, bytes: string) => inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const tree = await createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false }).byName(live, name);
		if (!tree || 'message' in tree) throw new Error('실험을 열지 못했습니다.');
		return putFiles(tree, await tip(), [{ path: file, bytes: Buffer.from(bytes) }], '요청 1개 등록');
	});

	it('저장과 커밋 사이에 바뀐 다른 파일은 커밋에 넣지 않고 그대로 두며, 같은 이름의 파일이 먼저 있으면 덮지 않는다', async () => {
		const open = await openChanges();
		const { work, trial, tip, put, edit } = open;
		await edit({ 'memo.txt': '저장한 글\n' });
		await put(work, { 'memo.txt': '그 사이의 편집\n', 'new.txt': '새 파일\n' });
		const saved = await putOn(open)(one, '{}\n');
		expect(saved).toEqual({ head: await tip(), problem: null, paths: [one] });
		expect(await trial('show', '--name-only', '--format=', 'HEAD')).toBe(one + '\n');
		expect((await trial('status', '--porcelain')).split('\n').filter(Boolean)).toEqual([' M memo.txt', '?? new.txt']);

		await put(work, { 'decks/book/requests/two.json': '먼저 있던 파일\n' });
		const head = await tip();
		expect((await putOn(open)('decks/book/requests/two.json', '{}\n')).problem).not.toBeNull();
		expect(await tip()).toBe(head);
		expect(await readFile(join(work, 'decks/book/requests/two.json'), 'utf8')).toBe('먼저 있던 파일\n');
	}, 60_000);

	it('커밋과 같은 파일만 바꾸고, 저장한 뒤에 고친 파일은 덮지 않는다', async () => {
		const open = await openChanges();
		const { work, trial, tip, put, edit } = open;
		await edit({ [one]: '처음\n' });
		expect(await putOn(open)(one, '바꾼 글\n')).toEqual({ head: await tip(), problem: null, paths: [one] });
		expect([await readFile(join(work, one), 'utf8'), await trial('show', 'HEAD:' + one)]).toEqual(['바꾼 글\n', '바꾼 글\n']);
		expect(await trial('status', '--porcelain')).toBe('');

		await put(work, { [one]: '그 사이의 편집\n' });
		const head = await tip();
		expect(await putOn(open)(one, '덮어쓸 글\n')).toMatchObject({ head, problem: 'external' });
		expect([await tip(), await readFile(join(work, one), 'utf8')]).toEqual([head, '그 사이의 편집\n']);
	}, 60_000);

	it('브랜치를 옮기지 못하면 바꾼 파일을 앞 내용으로 되돌리고 새로 놓은 파일은 거둔다', async () => {
		const open = await openChanges();
		const { root, work, trial, tip, edit } = open;
		await edit({ [one]: '처음\n' });
		const head = await tip();
		const lock = join(root, '.git/refs/heads', name + '.lock');
		await writeFile(lock, '');
		await expect(putOn(open)(one, '바꾼 글\n')).rejects.toThrow();
		await expect(putOn(open)('decks/book/requests/two.json', '{}\n')).rejects.toThrow();
		await rm(lock);
		expect([await tip(), await readFile(join(work, one), 'utf8'), await trial('status', '--porcelain')]).toEqual([head, '처음\n', '']);
	}, 60_000);
});

it('실제 허브의 세대로 장면 코드를 쓰는 구간을 가리고, 빌드가 깨지면 막지만 돌려보낼 수 있고, 고친 뒤 검사를 거쳐 합친다', async () => {
	const { root, git, start } = await fixture();
	const sample = join(HUB, 'examples/content/scenes/sample-card');
	const [declaration, preview] = await Promise.all(['scene.ts', 'preview.json'].map((file) => readFile(join(sample, file), 'utf8')));
	const scene = (tone: string) => "<script lang=\"ts\">\n\timport { mark } from '" + tone + "';\n" +
		"\tlet { props }: { props: { title: string } } = $props();\n</script>\n\n<p>{mark}{props.title}</p>\n";
	const put = async (base: string, files: Record<string, string>) => {
		for (const [file, bytes] of Object.entries(files)) {
			await mkdir(dirname(join(base, file)), { recursive: true });
			await writeFile(join(base, file), bytes);
		}
	};
	const card = (id: string) => ({
		['scenes/' + id + '/scene.ts']: declaration.replace("'sample-card'", "'" + id + "'"),
		['scenes/' + id + '/preview.json']: preview
	});
	await put(root, {
		...card('one'), ...card('two'), ...card('three'), 'scenes/shared/mark.ts': "export const mark = '· ';\n", 'scenes/shared/other.ts': "export const mark = '- ';\n",
		'scenes/one/Scene.svelte': scene('../shared/mark.ts'), 'scenes/two/Scene.svelte': scene('../shared/mark.ts'), 'scenes/three/Scene.svelte': scene('../shared/other.ts'),
		[path]: format(deck(...['one', 'two', 'three'].map((id) => segment(id, id, { scene: id }))))
	});
	await git('add', '-A');
	await git('commit', '-qm', '장면 셋');
	const hub = await start();
	const work = join(root + '.workspaces', name);
	const cli = async (cwd: string, ...args: string[]) => {
		const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
		expect(result.code, result.output + hub.output()).toBe(0);
	};
	const changes = async () => {
		const response = await fetch(hub.url + '/api/w/' + name + '/changes');
		const raw = await response.text();
		expect(response.status, raw + hub.output()).toBe(200);
		expect(raw).not.toContain(root);
		return JSON.parse(raw);
	};
	await cli(root, 'try', name);
	await put(work, { 'scenes/shared/mark.ts': "export const mark = '★ ';\n" });
	await cli(work, 'save');
	await vi.waitFor(async () => {
		const body = await changes();
		expect(rows(body)).toEqual([['one', 'changed', 'code', false], ['two', 'changed', 'code', false]]);
		expect(body.outside).not.toContain('scenes/shared/mark.ts');
	}, { timeout: 60_000, interval: 500 });

	await put(work, { 'scenes/one/Scene.svelte': '<p>{닫지 않은' });
	await cli(work, 'save');
	const broken = await vi.waitFor(async () => {
		const body = await changes();
		expect(body.blocks.map(({ message }: { message: string }) => message)).toEqual([expect.stringContaining('실험의 마지막 빌드가 실패했습니다.')]);
		return body;
	}, { timeout: 60_000, interval: 500 });
	const returned = await fetch(hub.url + '/api/w/' + name + '/changes/return', {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' },
		body: JSON.stringify({ notes: [{ deck: 'book', segment: 'one', beat: null, text: '별표를 빼 주세요' }] })
	});
	const { requests } = await returned.json();
	expect(returned.status, hub.output()).toBe(201);
	const request = join(work, 'decks/book/requests', requests[0] + '.json');
	expect(JSON.parse(await readFile(request, 'utf8'))).toMatchObject({ target: { segment: 'one' }, text: '별표를 빼 주세요', status: 'open' });

	const land = async (tag: string) => fetch(hub.url + '/api/experiments', {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': tag }, body: JSON.stringify({ action: 'land', name })
	});
	const before = (await git('rev-parse', 'HEAD')).trim();
	const unbuilt = await land((await changes()).tag);
	expect(unbuilt.status).toBe(409);
	expect((await unbuilt.json()).message).toBe(broken.blocks[0].message);
	await put(work, { 'scenes/one/Scene.svelte': scene('../shared/mark.ts'), [path]: '검사를 통과하지 못하는 덱\n' });
	await cli(work, 'save');
	await vi.waitFor(async () => expect(codes(await changes())).toEqual([]), { timeout: 60_000, interval: 500 });
	const refused = await land((await changes()).tag);
	expect(refused.status).toBe(422);
	expect((await refused.json()).message.split('\n').length).toBeGreaterThan(1);
	expect((await git('rev-parse', 'HEAD')).trim()).toBe(before);
	await writeFile(join(work, path), await readFile(join(root, path)));
	await cli(work, 'save');
	await cli(work, 'request', 'reply', 'book', requests[0], '--revision', createHash('sha256').update(await readFile(request)).digest('hex'), '--reply', '다시 그렸습니다');
	await vi.waitFor(async () => expect(codes(await changes())).toEqual([]), { timeout: 60_000, interval: 500 });
	const seen = await changes();
	const landed = await land(seen.tag);
	expect(landed.status, hub.output()).toBe(200);
	const { commit, ...result } = await landed.json();
	expect(result).toEqual({ state: 'landed', kept: [{ deck: 'book', segments: ['one', 'two'] }] });
	expect((await git('rev-list', '--parents', '-n', '1', 'HEAD')).trim().split(' ')).toEqual([commit, before, seen.head]);
	expect(await changes()).toMatchObject({ owner: 'files', decks: [], outside: [], blocks: [] });
	// 라이브의 덱에 버전이 더해졌다. 이어 고치기 전에 받는다.
	await cli(work, 'catchup');

	// 라이브의 셋째 장면이 실험이 고친 파일을 쓰기 시작했다. 라이브를 다시 짓기 전에는 셋째 구간을 모르므로 까닭을 바꿔 막는다.
	await put(work, { 'scenes/shared/mark.ts': "export const mark = '◆ ';\n" });
	await cli(work, 'save');
	await put(root, { 'scenes/three/Scene.svelte': scene('../shared/mark.ts') });
	await git('add', '-A');
	await git('commit', '-qm', '셋째 장면');
	const settled = await vi.waitFor(async () => {
		const body = await changes();
		expect(codes(body)).not.toContain('build');
		return body;
	}, { timeout: 60_000, interval: 50 });
	expect(rows(settled)).toEqual([['one', 'changed', 'code', false], ['two', 'changed', 'code', false], ['three', 'changed', 'code', true]]);
}, 240_000);
