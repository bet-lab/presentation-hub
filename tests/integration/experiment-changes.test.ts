/** 실험의 비교·승인·돌려보내기를 응답과 Git, 작업 사본의 파일로 확인한다. */
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitIn } from '../helpers/content-repo.ts';
import { deck, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';

type Body = {
	blocks: { code: string; message: string }[];
	decks: { id: string; canvas: object; segments: { id: string; kind: string; causes: string[]; both: boolean }[] }[];
};
const rows = ({ decks }: Body) =>
	decks.flatMap(({ segments }) => segments.map(({ id, kind, causes, both }) => [id, kind, causes.join(), both]));
const codes = ({ blocks }: Body) => blocks.map(({ code }) => code);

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
		expect(codes(both)).toEqual(['both', 'conflict']);
		expect(both.blocks[0].message).toMatch(/「책」 1번.*hub catchup/s);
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
		expect(guessed.blocks).toEqual([]);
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
