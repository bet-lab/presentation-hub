/** 두 방향의 병합, 최종본과 덱을 되돌리는 순서, 삭제 직전에 읽을 수 없어진 실험을 확인한다. */
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { libraryApi } from '../../src/apps/hub-server/library-api.server.ts';
import { createWriteService, mergeCommits, requestHistory, themeChecks } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { themeCss } from '../helpers/theme.ts';
import { deckFile, openFinals } from './finals-fixture.ts';
import { fixture, put } from './theme-fixture.ts';

const folder = 'themes/spare';
const css = folder + '/theme.css';
const final = 'finals/2026-12-30-1234abcd/deck.json';
const held = { v: 1, theme: 'spare', title: '책' };

async function prepare() {
	const repo = await fixture();
	const commit = async () => {
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '수정');
		return repo.head();
	};
	await put(repo.root, css, themeCss('spare'));
	await put(repo.root, folder + '/font.woff2', '글꼴');
	await put(repo.root, folder + '/theme.json', { v: 1, id: 'spare', name: '여분', status: 'candidate', sources: [], reinterpret: [] });
	const base = await commit();
	await rename(join(repo.root, folder), join(repo.root, 'themes/fresh'));
	const erased = await commit();
	await repo.git('switch', '-qc', 'other', base);
	return { ...repo, commit, base, erased };
}

it('한쪽이 테마를 지우고 다른 쪽이 그 테마의 최종본을 보관하면 양쪽 모두 거절한다', async () => {
	const { root, commit, erased } = await prepare();
	await put(root, final, held);
	const kept = await commit();
	for (const [ours, theirs] of [[erased, kept], [kept, erased]]) {
		const result = await mergeCommits({ root, ours, theirs });
		if (result.problem) throw new Error(result.problem);
		const check = await themeChecks(await requestHistory(root, readCheckout, result.commit, ours));
		expect.soft(check.issues).toMatchObject([{ file: final, message: expect.stringContaining('spare') }]);
	}
});

it('테마가 없던 판에서 실험이 새로 더한 최종본은 막고 양쪽에 이미 깨져 있던 것은 남긴다', async () => {
	const { root, git, commit, erased } = await prepare();
	await git('switch', '-q', 'main');
	await put(root, final, held);
	const broken = await commit();
	const added = await themeChecks(await requestHistory(root, readCheckout, broken, erased));
	expect.soft(added.issues).toMatchObject([{ file: final }]);
	await put(root, 'a', '하나');
	const a = await commit();
	await git('switch', '-qc', 'old', broken);
	await put(root, 'b', '둘');
	const b = await commit();
	for (const [ours, theirs] of [[a, b], [b, a]]) {
		const result = await mergeCommits({ root, ours, theirs });
		if (result.problem) throw new Error(result.problem);
		expect((await themeChecks(await requestHistory(root, readCheckout, result.commit, ours))).issues).toEqual([]);
	}
});

it('합치기 전 한쪽에서 이미 테마가 사라진 최종본은 동기화 양쪽과 그 판에 하는 반영을 막지 않는다', async () => {
	const { root, git, commit } = await prepare();
	await put(root, final, held);
	const base = await commit();
	await git('rm', '-rq', folder);
	const broken = await commit();
	await git('switch', '-qc', 'paper', base);
	await put(root, 'article.txt', '다른 곳');
	const edited = await commit();
	for (const [ours, theirs] of [[broken, edited], [edited, broken]]) {
		const result = await mergeCommits({ root, ours, theirs });
		if (result.problem) throw new Error(result.problem);
		const history = await requestHistory(root, readCheckout, result.commit, ours);
		expect((await themeChecks(history, { remote: theirs })).issues).toEqual([]);
		const landed = await themeChecks(history, {});
		expect(landed.issues).toHaveLength(ours === broken ? 0 : 1);
	}
});

it('이름이 다른 테마로 CSS·판정·글꼴 수정을 옮기지 않는다', async () => {
	const { root, commit, erased } = await prepare();
	await put(root, css, themeCss('spare') + '\n');
	await put(root, folder + '/font.woff2', '다른 글꼴');
	await put(root, folder + '/theme.json', { v: 1, id: 'spare', name: '고침' });
	const edited = await commit();
	for (const [ours, theirs] of [[erased, edited], [edited, erased]]) {
		expect(await mergeCommits({ root, ours, theirs })).toMatchObject({
			problem: 'merge', paths: expect.arrayContaining([css, folder + '/theme.json', folder + '/font.woff2'])
		});
	}
});

it('덱과 최종본을 삭제하고 테마까지 없애면 테마부터 되돌리라고 알린다', async () => {
	const f = await openFinals({ files: { [css]: themeCss('spare') } });
	f.checks.themes.push('spare');
	await f.save({ ...f.deck, theme: 'spare' });
	const copy = await f.kept();
	const removed = await f.change('DELETE', copy.id, null, { 'if-match': copy.etag });
	const deck = await f.answer(await f.decks('DELETE', 'talk', null, { 'if-match': await f.tag(deckFile) }));
	expect([removed.status, deck.status]).toEqual([200, 200]);
	await f.restart({ [css]: null });
	const before = await f.head();
	const expected = { status: 409, body: { message: '먼저 테마 spare를 되돌려 주세요.' } };
	expect.soft(await f.change('POST', copy.id, { undelete: removed.body.commit }, { 'if-none-match': '*' })).toMatchObject(expected);
	expect.soft(await f.create('talk', { undelete: deck.body.commit })).toMatchObject(expected);
	expect(await f.head()).toBe(before);
}, 120_000);

it('읽을 수 없게 된 실험은 이름을 알려 삭제를 막는다', async () => {
	const repo = await fixture();
	await put(repo.root, css, themeCss('spare'));
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '여분');
	const path = join(repo.dir, 'gone');
	const service = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
		readCheckout, listWorkspaces: async () => ({ workspaces: [{ name: 'paper', path, openable: true }] }),
		validate: async () => true, library: {
			...libraryApi, eventRevision: () => '', workspaceEventRevision: () => '', changed() {}, workspaceChanged() {}
		}
	}, { testResources: false });
	repo.close.push(service.close);
	await service.ready;
	const origin = 'https://hub.example';
	const url = origin + '/api/themes';
	const list = await (await service.themes(new Request(url), {})).json();
	const tag = list.folderTags.find((entry: { id: string }) => entry.id === 'spare').tag;
	const response = await service.themes(new Request(url + '/spare', {
		method: 'DELETE', headers: { origin, 'if-match': tag }
	}), { id: 'spare' });
	expect(response.status).toBe(409);
	expect((await response.json()).message).toContain('paper');
});
