/** 참고, 애셋, 묶음을 지우고 되돌리는 길을 빌드한 허브와 실제 Git으로 대조한다. 지운 것 말고는 어떤 파일도 바뀌지 않아야 한다. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { uploadAsset } from '../../src/slices/references/asset-upload.client.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { sha256 } from '../helpers/media-add.ts';
import { experiment, listen } from './deck-save-fixture.ts';
import { collected, fixture, ink, meta, post, put, site } from './theme-fixture.ts';

const live = '/api/library';
const paper = '/api/w/paper/library';
const loose = { ...site, id: 'site-loose', title: '남는 참고' };
const spare = { v: 1, id: 'spare', name: '빈 묶음', about: [], members: [], created: collected };
const shot = { ...site, id: 'site-0123456789abcdef01234567', title: '올린 그림', collected: { at: '2026-12-26T01:02:03.000Z', how: '파일 올리기' } };
const asset = { ...shot, id: 'asset-shot', kind: 'asset', from: shot.id };
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const file = (path: string) => 'library/' + path + '.json';
const used = (where: string) => [409, { message: where + '에서 쓰고 있어 삭제하지 않았습니다.' }];

function send(hub: Hub, method: string, path: string, headers: Record<string, string>, body?: object) {
	return fetch(hub.url + path, {
		method, body: body && JSON.stringify(body),
		headers: { origin: hub.url, 'content-type': body ? 'application/json' : 'application/octet-stream', ...headers }
	});
}
const remove = (hub: Hub, path: string, tag: string | null, base = live, headers: Record<string, string> = {}) =>
	send(hub, 'DELETE', base + '/' + path, { ...(tag && { 'if-match': tag }), ...headers });
const restore = (hub: Hub, path: string, undelete: string, base = live) =>
	send(hub, 'POST', base + '/' + path, { 'if-none-match': '*' }, { undelete });
/** 본문이 비었으면 null이다. */
const answer = async (response: Response) => {
	const text = await response.text();
	return [response.status, text ? JSON.parse(text) : null];
};
/** 화면이 삭제마다 짓는 번호다. 답을 잃으면 다시 지우라고 하지 않고 같은 번호로 마쳤는지만 묻는다. */
const numbered = () => {
	const number = randomUUID();
	return { SEND: { 'x-hub-removal': number }, number, trailer: 'Hub-Removal: ' + number };
};
const asked = async (hub: Hub, { number }: { number: string }, base = live) => answer(await fetch(hub.url + base + '/removals?number=' + encodeURIComponent(number)));
const NOT_REMOVED = [412, { message: '삭제하지 못했습니다. 목록을 확인해 주세요.' }];
const CHANGED = [412, { message: '삭제했지만 그 뒤에 다른 곳에서 바꿨습니다. 목록을 확인해 주세요.' }];

/** 테마와 묶음이 쓰는 참고 옆에 아무도 쓰지 않는 참고와 빈 묶음, 파일로 올린 애셋을 더한다. */
async function stocked(extra: [string, object][] = []) {
	const repo = await fixture();
	const rows: [string, object][] = [
		['items/site-loose', loose], ['sets/spare', spare], ['items/' + shot.id, shot], ['items/asset-shot', asset], ...extra
	];
	for (const [path, value] of rows) await put(repo.root, file(path), value);
	await chmod(join(repo.root, file('items/site-loose')), 0o755);
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '지울 자료');
	return { ...repo, initial: await repo.head() };
}

/** 화면이 읽는 목록에서 이름과 지울 때 보낼 태그를 얻는다. */
async function listed(hub: Hub, base = live) {
	const response = await fetch(hub.url + base);
	expect(response.status, hub.output()).toBe(200);
	const data: { items: { id: string }[]; sets: { id: string }[]; fileTags: { path: string; tag: string }[] } = await response.json();
	return {
		ids: [...data.items, ...data.sets].map(({ id }) => id).sort(),
		tag: (path: string) => data.fileTags.find((entry) => entry.path === path)?.tag ?? ''
	};
}

async function removed(hub: Hub, path: string, base = live) {
	const response = await remove(hub, path, (await listed(hub, base)).tag(path), base);
	const text = await response.text();
	expect(response.status, text + hub.output()).toBe(200);
	const { commit }: { commit: string } = JSON.parse(text);
	expect(commit).toMatch(/^[0-9a-f]{40}$/);
	return commit;
}

/** 실험 paper 를 띄우고, 실험 창이 하는 일과 묶음을 고치는 일을 준다. */
async function branched(extra: [string, object][] = []) {
	const repo = await stocked(extra);
	const tree = await experiment(repo.root);
	const hub = await repo.start();
	const view = () => fetch(hub.url + '/api/experiments?name=paper');
	return {
		repo, tree, hub, state: async () => (await view()).json(),
		act: async (action: object) => answer(await send(hub, 'POST', '/api/experiments', {
			'if-match': (await view()).headers.get('etag') ?? ''
		}, { name: 'paper', ...action })),
		member: async (base: string, set: string, change: object) =>
			expect((await send(hub, 'PUT', base + '/sets/' + set, { 'if-match': (await listed(hub, base)).tag('sets/' + set) }, change)).status, hub.output()).toBe(204),
		favorite: async (base: string, item: string) =>
			expect((await send(hub, 'PUT', base + '/items/' + item, { 'if-match': (await listed(hub, base)).tag('items/' + item) }, { favorite: true })).status, hub.output()).toBe(204)
	};
}
const done = [200, { state: 'updated' }];
const refused = (first: string, ...parts: string[][]) => [409, { message: [first, ...parts.map((lines) => lines.join('\n'))].join('\n\n') }];
const stopped = '라이브 변경을 가져오지 않았습니다. 실험은 그대로입니다.';
const unsaved = '해결한 내용을 저장하지 않았습니다. 「가져오기 중단」을 누르고 아래대로 하세요.';
const removedLive = '라이브에서 삭제한 참고를 이 실험에서 쓰고 있습니다. 실험의 쓰는 곳에서 뺀 뒤 다시 가져오세요.';
const removedHere = '이 실험에서 삭제한 참고를 라이브에서 쓰고 있습니다. 라이브의 쓰는 곳에서 뺀 뒤 다시 가져오세요.';

describe('참고, 애셋, 묶음 지우기', { timeout: 150_000 }, () => {
	it.each([['라이브', live], ['허브가 맡은 실험', paper]])('%s에서 고른 파일만 한 커밋으로 지우고, 그 사이 다른 저장이 들어와도 바이트와 권한까지 되돌린다', async (_, base) => {
		const repo = await stocked();
		const tree = base === paper ? await experiment(repo.root) : null;
		const git = gitIn(tree?.root ?? repo.root);
		const hub = await repo.start();
		if (tree) expect((await fetch(hub.url + '/w/paper/decks.json')).status, hub.output()).toBe(200);
		const start = (await git('rev-parse', 'HEAD')).trim();
		const entry = await git('ls-tree', 'HEAD', file('items/site-loose'));
		expect(entry).toMatch(/^100755 /);
		const events = await listen(hub, tree ? '/w/paper/events' : '/events');
		try {
			const before = await listed(hub, base);
			expect(before.tag('items/site-loose')).toBe(tagOf(JSON.stringify(loose, null, 2) + '\n'));
			const commit = await removed(hub, 'items/site-loose', base);
			expect((await git('rev-parse', 'HEAD')).trim()).toBe(commit);
			expect((await git('log', '--format=%s', start + '..HEAD')).trim()).toBe('참고 자료 지우기 site-loose');
			expect((await git('diff', '--name-status', start, 'HEAD')).trim()).toBe('D\t' + file('items/site-loose'));
			expect(await git('status', '--porcelain')).toBe('');
			expect((await listed(hub, base)).ids).toEqual(before.ids.filter((id) => id !== 'site-loose'));
			await expect.poll(() => events.count('library'), { timeout: 30_000 }).toBeGreaterThan(0);

			const set = await removed(hub, 'sets/spare', base);
			expect((await git('diff', '--name-status', commit, 'HEAD')).trim()).toBe('D\t' + file('sets/spare'));
			// 되돌리기 전에 다른 창이 같은 자료의 다른 파일을 고친다.
			const saved = await send(hub, 'PUT', base + '/items/site-paper', { 'if-match': before.tag('items/site-paper') }, { favorite: true });
			expect(saved.status, hub.output()).toBe(204);

			const seen = events.count('library');
			const back = await restore(hub, 'items/site-loose', commit, base);
			expect(back.status, await back.text() + hub.output()).toBe(201);
			expect(back.headers.get('etag')).toBe(before.tag('items/site-loose'));
			expect(await git('ls-tree', 'HEAD', file('items/site-loose'))).toBe(entry);
			expect((await git('diff', '--name-status', 'HEAD^', 'HEAD')).trim()).toBe('A\t' + file('items/site-loose'));
			expect(JSON.parse(await git('show', 'HEAD:' + file('items/site-paper'))).favorite).toBe(true);
			expect((await restore(hub, 'sets/spare', set, base)).status, hub.output()).toBe(201);
			expect((await listed(hub, base)).ids).toEqual(before.ids);
			await expect.poll(() => events.count('library'), { timeout: 30_000 }).toBeGreaterThan(seen);
			expect(await answer(await restore(hub, 'items/site-loose', commit, base))).toEqual([412, { message: '같은 자료가 이미 있어 되돌리지 않았습니다.' }]);
			expect(await git('status', '--porcelain')).toBe('');
		} finally {
			await events.close();
		}
		if (tree) expect(await repo.head()).toBe(repo.initial);
	});

	it('조건과 출처가 맞지 않거나 쓰는 곳이 있으면 커밋하지 않고 어디서 쓰는지 제목으로 알린다', async () => {
		const calm = { v: 1, id: 'calm', text: '차분하게', basis: 'said', state: 'confirmed', from: 'site-loose', scope: 'spare' };
		const repo = await stocked([['statements/calm', calm]]);
		const hub = await repo.start();
		const { tag } = await listed(hub);
		const mine = tag('items/site-loose');
		expect((await remove(hub, 'items/site-loose', null)).status).toBe(428);
		expect((await remove(hub, 'items/site-loose', tagOf('다른 글'))).status).toBe(412);
		expect((await remove(hub, 'items/site-loose', mine, live, { origin: 'https://other.example' })).status).toBe(403);
		expect((await remove(hub, 'items/site-none', mine)).status).toBe(404);
		expect((await remove(hub, 'statements/calm', mine)).status).toBe(405);
		for (const path of ['reasons', 'items/%2E%2E', 'items/site-loose%2F..', 'sets/Paper']) {
			expect((await remove(hub, path, mine)).status, path).toBeGreaterThanOrEqual(400);
		}

		for (const [path, where] of [
			['items/site-paper', '테마 「먹」 · 허브 토큰 「library/hub-tokens.json」 · 묶음 「초록」 · 애셋 「초록」'],
			['items/asset-paper', '테마 「먹」'], ['sets/paper', '테마 「먹」'],
			['items/site-loose', '취향 메모 「차분하게」'], ['sets/spare', '취향 메모 「차분하게」']
		]) expect(await answer(await remove(hub, path, tag(path))), path).toEqual(used(where));

		for (const commit of [repo.initial, '--all', 'f'.repeat(40)]) expect((await restore(hub, 'items/site-loose', commit)).status, commit).toBe(400);
		expect(await repo.head()).toBe(repo.initial);
		// 다른 자료를 지운 커밋이고, 함께 지운 원본만 되돌리면 앞 판과 다른 결과가 된다.
		const other = await removed(hub, 'items/asset-shot');
		for (const path of ['items/site-loose', 'items/' + shot.id]) expect((await restore(hub, path, other)).status, path).toBe(400);
		expect(await repo.head()).toBe(other);
	});

	it('끝나지 않은 요청이 가리키면 남기고, 완료한 요청만 남았으면 지운 뒤에도 다른 저장이 이어진다', async () => {
		const repo = await stocked();
		const hub = await repo.start();
		const asked = await send(hub, 'POST', '/api/requests', {}, { deck: null, text: '색을 옮겨 주세요.\n표지에도.', target: { item: 'site-loose' } });
		const text = await asked.text();
		expect(asked.status, text + hub.output()).toBe(201);
		const { id }: { id: string } = JSON.parse(text);
		const { tag } = await listed(hub);
		expect(await answer(await remove(hub, 'items/site-loose', tag('items/site-loose')))).toEqual(used('끝나지 않은 요청 「색을 옮겨 주세요.」'));

		const raw = await readFile(join(repo.root, 'library/requests', id + '.json'), 'utf8');
		const done = await send(hub, 'PUT', '/api/requests/library/' + id, { 'if-match': tagOf(raw) }, { status: 'done', reply: '옮겼습니다.' });
		expect(done.ok, await done.text() + hub.output()).toBe(true);
		await removed(hub, 'items/site-loose');
		const saved = await send(hub, 'PUT', live + '/items/site-paper', { 'if-match': tag('items/site-paper') }, { favorite: true });
		expect(saved.status, await saved.text() + hub.output()).toBe(204);
	});

	it('올린 애셋은 함께 생긴 원본까지 한 커밋에서 지우고, 덱이 쓰는 애셋과 묶음에 든 원본은 남긴다', async () => {
		const repo = await stocked();
		const hub = await repo.start();
		const upload = async (id: string) => {
			const bytes = await sharp(randomBytes(12 * 8 * 3), { raw: { width: 12, height: 8, channels: 3 } }).png().toBuffer();
			const request: typeof fetch = (url, init) => {
				const headers = new Headers(init?.headers);
				headers.set('origin', hub.url);
				return fetch(new URL(String(url), hub.url), { ...init, headers });
			};
			const input = { id, title: '격자', source: '직접 그림', rights: '직접 제작', file: new File([new Uint8Array(bytes)], id + '.png') };
			expect(await uploadAsset(live, input, AbortSignal.timeout(60_000), request), hub.output()).toBeNull();
			const { from }: { from: string } = JSON.parse(await repo.git('show', 'HEAD:' + file('items/' + id)));
			return { from, hash: sha256(bytes) };
		};
		const changed = async (from: string) => (await repo.git('diff', '--name-status', from, 'HEAD')).trim();
		const one = await upload('asset-one');
		const before = await repo.head();
		const commit = await removed(hub, 'items/asset-one');
		expect(await changed(before)).toBe(['asset-one', one.from].map((id) => 'D\t' + file('items/' + id)).join('\n'));
		// 그림의 기록은 덱을 지울 때처럼 남는다. 자동 정리는 기록이 있는 매체를 지우지 않으므로 바이트도 남는다.
		expect((await fetch(hub.url + '/media/' + one.hash)).status).toBe(200);
		expect((await restore(hub, 'items/asset-one', commit)).status, hub.output()).toBe(201);
		expect(await changed(before)).toBe('');

		const { tag } = await listed(hub);
		const grouped = await send(hub, 'PUT', live + '/sets/spare', { 'if-match': tag('sets/spare') }, { add: { item: one.from } });
		expect(grouped.status, await grouped.text() + hub.output()).toBe(204);
		const held = await repo.head();
		await removed(hub, 'items/asset-one');
		expect(await changed(held)).toBe('D\t' + file('items/asset-one'));

		const two = await upload('asset-two');
		const deck = JSON.parse(await repo.git('show', 'HEAD:decks/book/deck.json'));
		await put(repo.root, 'decks/book/deck.json', {
			...deck, segments: [...deck.segments, { id: 'grid', scene: 'photo', sceneVersion: 1, seed: 1, props: { image: 'media:' + two.hash }, beats: [] }]
		});
		await repo.git('commit', '-qam', '덱에 그림을 쓴다');
		await expect.poll(async () => answer(await remove(hub, 'items/asset-two', (await listed(hub)).tag('items/asset-two'))), { timeout: 30_000 }).toEqual(used('덱 「책」'));
	});

	it('고른 애셋 여럿을 커밋 하나로 지우고 되돌린다. 하나라도 쓰는 곳이 있거나 바뀌었으면 아무것도 지우지 않는다', async () => {
		const cut = { ...asset, id: 'asset-cut', title: '잘라 낸 그림', from: 'site-paper', collected };
		const { root, git, head, start, initial } = await stocked([['items/asset-cut', cut]]);
		const hub = await start();
		const { tag } = await listed(hub);
		const pick = (...ids: string[]) => ids.map((id) => ({ id, tag: tag('items/' + id) }));
		const several = (body: object, base = live, headers = {}) => send(hub, 'POST', base + '/removals', headers, body);

		expect(await answer(await several({ remove: pick('asset-cut', 'asset-paper', 'asset-shot') }))).toEqual([409, {
			message: '쓰는 곳이 있어 삭제하지 않았습니다. 「초록」(테마 「먹」)', used: [{ id: 'asset-paper', title: '초록', users: '테마 「먹」' }]
		}]);
		expect((await several({ remove: [...pick('asset-shot'), { id: 'asset-cut', tag: tagOf('다른 글') }] })).status).toBe(412);
		expect((await several({ remove: [...pick('asset-shot'), { id: 'asset-none', tag: tagOf('없는 글') }] })).status).toBe(412);
		for (const remove of [[], pick('asset-shot', 'asset-shot'), pick('asset-shot', 'site-loose'), [{ id: 'asset-../../decks', tag: tagOf('') }]]) {
			expect((await several({ remove })).status, JSON.stringify(remove)).toBe(400);
		}
		expect((await several({ remove: pick('asset-shot') }, live, { origin: 'https://other.example' })).status).toBe(403);
		expect(await head()).toBe(initial);

		const [status, body] = await answer(await several({ remove: pick('asset-shot', 'asset-cut') }));
		expect(status, JSON.stringify(body) + hub.output()).toBe(200);
		expect((await git('log', '--format=%s', initial + '..HEAD')).trim()).toBe('애셋 2개 지우기');
		// 파일을 올려 함께 생긴 원본은 같이 가고, 잘라 낸 원본은 남는다.
		expect((await git('diff', '--name-status', initial, 'HEAD')).trim().split('\n')).toEqual(
			['asset-cut', 'asset-shot', shot.id].map((id) => 'D\t' + file('items/' + id)));
		expect((await several({ undelete: initial })).status).toBe(400);
		// 하나씩 되돌리는 길로는 여럿을 지운 커밋의 일부만 되살릴 수 없다.
		expect((await restore(hub, 'items/asset-shot', body.commit)).status).toBe(400);
		expect((await several({ undelete: body.commit })).status, hub.output()).toBe(201);
		expect((await git('diff', '--name-status', initial, 'HEAD')).trim()).toBe('');
		expect((await several({ undelete: body.commit })).status).toBe(412);
		expect(await git('status', '--porcelain')).toBe('');

		await experiment(root);
		await expect.poll(async () => (await fetch(hub.url + paper)).status, { timeout: 30_000 }).toBe(200);
		const kept = await head();
		expect((await several({ remove: pick('asset-cut') }, paper)).status, hub.output()).toBe(200);
		expect(await head()).toBe(kept);
		expect((await listed(hub, paper)).ids).not.toContain('asset-cut');
		expect((await listed(hub)).ids).toContain('asset-cut');
	});

	it('답을 잃은 화면이 물으면 제 번호의 커밋만 알려 준다. 그 사이 다른 창이 되돌린 것을 다시 지우거나, 다른 창이 다시 지운 커밋을 알려 주지 않는다', async () => {
		const cut = { ...asset, id: 'asset-cut', title: '잘라 낸 그림', from: 'site-paper', collected };
		const { head, start, git, initial } = await stocked([['items/asset-cut', cut]]);
		const hub = await start();
		const { tag } = await listed(hub);
		const rows = ['asset-cut', 'asset-shot'].map((id) => ({ id, tag: tag('items/' + id) }));
		const several = async (body: object, headers = {}) => answer(await send(hub, 'POST', live + '/removals', headers, body));
		const one = async (headers: Record<string, string>) => answer(await remove(hub, 'items/site-loose', tag('items/site-loose'), live, headers));
		const [loner, pair] = [numbered(), numbered()];
		for (const mine of [loner, pair]) expect(await asked(hub, mine)).toEqual(NOT_REMOVED);
		// 번호가 아니면 지우지도 묻지도 않는다.
		for (const bad of ['1', '', randomUUID() + ' x']) {
			expect((await one({ 'x-hub-removal': bad }))[0], bad).toBe(400);
			expect((await several({ remove: rows }, { 'x-hub-removal': bad }))[0], bad).toBe(400);
			expect((await asked(hub, { number: bad }))[0], bad).toBe(400);
		}
		expect(await head()).toBe(initial);
		const [, { commit }] = await one(loner.SEND);
		expect((await git('log', '-1', '--format=%H%n%B')).trimEnd()).toBe([commit, '참고 자료 지우기 site-loose', '', loner.trailer].join('\n'));
		expect(await asked(hub, loner)).toEqual([200, { commit }]);
		// 다른 창이 같은 것을 뒤늦게 지우라고 하면 이미 없다고 한다. 남의 삭제를 제 삭제로 알리지 않는다.
		expect((await one(numbered().SEND))[0]).toBe(404);
		expect(await asked(hub, numbered())).toEqual(NOT_REMOVED);

		const [, first] = await several({ remove: rows }, pair.SEND);
		expect(first).toEqual({ commit: await head() });
		for (const [mine, sent] of [[pair, first], [loner, { commit }]]) expect(await asked(hub, mine)).toEqual([200, sent]);
		expect((await several({ remove: rows }))[0]).toBe(412);
		expect(await head()).toBe(first.commit);

		const again = async (undelete: string) => (await send(hub, 'POST', live + '/removals', {}, { undelete })).status;
		expect(await again(first.commit), hub.output()).toBe(201);
		const restored = await head();
		expect(await asked(hub, pair)).toEqual(CHANGED);
		expect(await head()).toBe(restored);
		// 다른 창이 같은 것을 다시 지웠다. 처음 화면이 그 커밋을 받으면 남의 삭제를 되돌리게 된다.
		const other = numbered();
		const [, second] = await several({ remove: rows }, other.SEND);
		expect(second.commit).not.toBe(first.commit);
		expect(await asked(hub, pair)).toEqual(CHANGED);
		expect(await asked(hub, other)).toEqual([200, second]);
		expect(await several({ undelete: first.commit })).toEqual([412, { message: '되돌렸다가 다시 삭제한 자료가 있어 되돌리지 않았습니다.' }]);
		expect(await again(second.commit), hub.output()).toBe(201);
		expect((await restore(hub, 'items/site-loose', commit)).status, hub.output()).toBe(201);
		expect((await git('diff', '--name-status', initial, 'HEAD')).trim()).toBe('');
	});

	it('테마로 열 수 없는 파일이나 허브 토큰이 출처로 적은 애셋은 어디서 쓰는지 알린다. 그 파일을 읽지 못하면 지우지 않는다', async () => {
		const cut = { ...asset, id: 'asset-cut', title: '잘라 낸 그림', from: 'site-paper', collected };
		const { root, git, head, start } = await stocked([
			['items/asset-cut', cut], ['hub-tokens', { v: 1, sources: [{ item: 'asset-cut', piece: '', took: '색' }], reinterpret: [] }]
		]);
		const hub = await start();
		const { tag } = await listed(hub);
		const rows = ['asset-cut', 'asset-shot'].map((id) => ({ id, tag: tag('items/' + id) }));
		const several = async (remove: object[]) => answer(await send(hub, 'POST', live + '/removals', {}, { remove }));
		const users = '허브 토큰 「library/hub-tokens.json」';
		const { origins } = await (await fetch(hub.url + live)).json();
		expect(origins).toMatchObject({ themes: [{ name: '먹' }], tokens: [{ item: 'asset-cut' }] });
		expect(await several(rows)).toEqual([409, {
			message: `쓰는 곳이 있어 삭제하지 않았습니다. 「잘라 낸 그림」(${users})`, used: [{ id: 'asset-cut', title: '잘라 낸 그림', users }]
		}]);

		// 폴더 이름이 규칙에 맞지 않고 CSS도 없어 테마로 열지 못하는 메타도 출처를 적었으면 쓰는 곳이다.
		await rm(join(root, 'library/hub-tokens.json'));
		await put(root, 'themes/Draft/theme.json', { name: '초안', sources: [{ item: 'asset-cut', piece: 3 }] });
		await git('add', '-A');
		await git('commit', '-qm', '테마를 시작한다');
		await expect.poll(async () => (await several(rows))[1].used, { timeout: 30_000 }).toEqual([{ id: 'asset-cut', title: '잘라 낸 그림', users: '테마 「초안」' }]);

		await writeFile(join(root, 'themes/Draft/theme.json'), '{ "sources": [');
		await git('commit', '-qam', '파일이 깨진다');
		const broken = await head();
		await expect.poll(() => several(rows.slice(1)), { timeout: 30_000 }).toEqual([422, { message: '읽지 못한 파일이 있어 삭제하지 않았습니다: themes/Draft/theme.json' }]);
		expect(await head()).toBe(broken);
	});

	it('사람이 메모를 더한 원본은 애셋과 함께 지우지 않고, 다른 칸이 틀린 요청도 세며, 읽지 못한 요청이나 같은 칸을 두 번 적은 덱이 있으면 지우지 않는다', async () => {
		const asked = randomUUID();
		const request = 'library/requests/' + asked + '.json';
		const aimed = { id: asked, at: '어제', text: '색을 옮겨 주세요.', target: { item: 'site-loose' }, status: 'open' };
		const repo = await stocked([['requests/' + asked, aimed]]);
		const hub = await repo.start();
		const { tag } = await listed(hub);
		expect(await answer(await remove(hub, 'items/site-loose', tag('items/site-loose')))).toEqual(used('끝나지 않은 요청 「색을 옮겨 주세요.」'));

		// 화면이 애셋을 고른 뒤 다른 사람이 원본에 메모를 더했다. 애셋의 태그는 그대로다.
		const noted = await send(hub, 'PUT', live + '/items/' + shot.id, { 'if-match': tag('items/' + shot.id) }, { favorite: true });
		expect(noted.status, await noted.text() + hub.output()).toBe(204);
		const before = await repo.head();
		const response = await remove(hub, 'items/asset-shot', tag('items/asset-shot'));
		const [status, body] = await answer(response);
		expect(status, JSON.stringify(body) + hub.output()).toBe(200);
		expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('D\t' + file('items/asset-shot'));
		expect((await restore(hub, 'items/asset-shot', body.commit)).status, hub.output()).toBe(201);
		expect((await repo.git('diff', '--name-status', before, 'HEAD')).trim()).toBe('');

		for (const [path, text] of [[request, '{ "target": { "item": "site-loose" }'], ['decks/book/deck.json', '{ "media": "media:' + 'a'.repeat(64) + '", "media": "" }']]) {
			const good = await repo.git('show', 'HEAD:' + path);
			await put(repo.root, path, text);
			await repo.git('commit', '-qam', '파일이 깨진다');
			const broken = await repo.head();
			await expect.poll(async () => answer(await remove(hub, 'items/asset-shot', tag('items/asset-shot'))), { timeout: 30_000 })
				.toEqual([422, { message: '읽지 못한 파일이 있어 삭제하지 않았습니다: ' + path }]);
			expect(await repo.head()).toBe(broken);
			await put(repo.root, path, good);
			await repo.git('commit', '-qam', '파일을 고친다');
		}
	});

	it('두 창이 동시에 고치고 지우면 먼저 닿은 하나만 저장하고, 되돌릴 때는 다른 사람이 더한 것을 남긴다', async () => {
		const repo = await stocked();
		const hub = await repo.start();
		const { tag } = await listed(hub);
		const both = async (path: string, other: () => Promise<Response>) => {
			const before = await repo.head();
			const answers = await Promise.all([remove(hub, path, tag(path)), other()]);
			expect((await repo.git('rev-list', '--count', before + '..HEAD')).trim(), hub.output()).toBe('1');
			expect(await repo.git('status', '--porcelain')).toBe('');
			return answers.map(({ status }) => status);
		};
		// 지우기가 먼저면 고칠 파일이 없고, 고치기가 먼저면 지우려던 판이 아니다.
		expect([[200, 412], [412, 204]]).toContainEqual(await both('items/site-loose', () =>
			send(hub, 'PUT', live + '/items/site-loose', { 'if-match': tag('items/site-loose') }, { favorite: true })));
		expect((await both('sets/spare', () => remove(hub, 'sets/spare', tag('sets/spare')))).sort()).toEqual([200, 404]);

		const commit = await removed(hub, 'items/asset-shot');
		await put(repo.root, file('items/asset-late'), { ...asset, id: 'asset-late', from: 'site-paper', collected });
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '다른 사람이 더한 애셋');
		const after = await repo.head();
		await expect.poll(async () => (await restore(hub, 'items/asset-shot', commit)).status, { timeout: 30_000 }).toBe(201);
		expect((await repo.git('diff', '--name-status', after, 'HEAD')).trim().split('\n')).toEqual(
			['asset-shot', shot.id].map((id) => 'A\t' + file('items/' + id)));
	});

	it('묶음을 지운 뒤 그 참고까지 지웠으면 참고부터 되돌려야 묶음이 돌아온다', async () => {
		const pair = { ...spare, members: [{ item: loose.id, note: '첫 쪽' }] };
		const repo = await stocked([['sets/spare', pair]]);
		const hub = await repo.start();
		const set = await removed(hub, 'sets/spare');
		const item = await removed(hub, 'items/site-loose');
		const [status, body] = await answer(await restore(hub, 'sets/spare', set));
		expect([status, body]).toEqual([422, { message: '이 자료가 가리키는 참고나 묶음이 그 사이 없어져 되돌리지 못했습니다. 함께 삭제한 것이 있으면 그것부터 되돌려 주세요.' }]);
		expect(await repo.head()).toBe(item);
		expect((await restore(hub, 'items/site-loose', item)).status, hub.output()).toBe(201);
		expect((await restore(hub, 'sets/spare', set)).status, hub.output()).toBe(201);
		expect((await repo.git('diff', '--name-status', repo.initial, 'HEAD')).trim()).toBe('');
	});

	it('라이브에서 지운 자료를 실험이 쓰고 있으면 가져오지 않고, 쓰는 곳에서 빼면 가져온다', async () => {
		const { hub, state, act, member, favorite } = await branched();
		// 충돌하지 않아도, 묶음이 없는 참고를 가리키게 되면 멈춘다.
		await member(paper, 'spare', { add: { item: 'site-loose' } });
		await removed(hub, 'items/site-loose');
		const before = await state();
		expect(await act({ action: 'catchup' })).toEqual(refused(stopped, [removedLive, '「남는 참고」: 묶음 「빈 묶음」에서 씁니다.']));
		expect(await state()).toEqual(before);
		await member(paper, 'spare', { remove: { item: 'site-loose' }, at: 0 });
		expect(await act({ action: 'catchup' })).toEqual(done);
		expect((await listed(hub, paper)).ids).not.toContain('site-loose');

		// 애셋을 남기기로 골라도 함께 지운 원본은 돌아오지 않는다. 저장하지 않고, 그만두면 처음의 실험이다.
		await favorite(paper, 'asset-shot');
		const kept = await listed(hub, paper);
		await removed(hub, 'items/asset-shot');
		expect(await act({ action: 'catchup' })).toEqual(done);
		const { items } = await state();
		expect(items).toHaveLength(1);
		expect(await act({ action: 'resolve', item: items[0].id, choice: 'ours' })).toEqual(done);
		expect(await act({ action: 'finish' })).toEqual(refused(unsaved, [
			'라이브에서 삭제한 자료의 일부만 남습니다. 다시 가져와 그 항목에서 「라이브 사용」을 고르세요.', '「올린 그림」: 애셋 「올린 그림」에서 씁니다.'
		]));
		expect(await act({ action: 'abort' })).toEqual(done);
		expect((await listed(hub, paper)).ids).toEqual(kept.ids);
	});

	it('실험에서 지운 자료를 라이브가 쓰기 시작했으면 지운 쪽과 쓰는 곳을 바르게 알리고, 라이브에서 빼면 가져온다', async () => {
		const { hub, state, act, member, favorite } = await branched();
		await removed(hub, 'items/site-loose', paper);
		await member(live, 'spare', { add: { item: 'site-loose' } });
		expect(await act({ action: 'catchup' })).toEqual(refused(stopped, [removedHere, '「남는 참고」: 묶음 「빈 묶음」에서 씁니다.']));
		await member(live, 'spare', { remove: { item: 'site-loose' }, at: 0 });
		expect(await act({ action: 'catchup' })).toEqual(done);
		expect((await listed(hub, paper)).ids).not.toContain('site-loose');

		// 라이브의 애셋을 고르면 실험에서 함께 지운 원본이 없다. 라이브에서 뺄 것이 아니라 고른 것을 바꿔야 한다.
		await removed(hub, 'items/asset-shot', paper);
		await favorite(live, 'asset-shot');
		expect(await act({ action: 'catchup' })).toEqual(done);
		const { items } = await state();
		expect(items).toHaveLength(1);
		expect(await act({ action: 'resolve', item: items[0].id, choice: 'theirs' })).toEqual(done);
		expect(await act({ action: 'finish' })).toEqual(refused(unsaved, [
			'이 실험에서 삭제한 자료의 일부만 남습니다. 다시 가져와 그 항목에서 「실험 사용」을 고르세요. 라이브의 자료를 남기려면 실험에서 삭제한 것을 먼저 되돌리세요.',
			'「올린 그림」: 애셋 「올린 그림」에서 씁니다.'
		]));
		expect(await act({ action: 'abort' })).toEqual(done);
		expect(await act({ action: 'catchup' })).toEqual(done);
		expect(await act({ action: 'resolve', item: (await state()).items[0].id, choice: 'ours' })).toEqual(done);
		expect(await act({ action: 'finish' })).toEqual(done);
		expect((await listed(hub, paper)).ids).not.toContain('asset-shot');
	});

	it('두 쪽이 서로 쓰는 참고를 지웠으면 두 까닭을 함께 알리고, 함께 지운 자료끼리의 관계는 세지 않는다', async () => {
		const far = { ...site, id: 'site-far', title: '먼 참고' };
		const other = { ...spare, id: 'other', name: '다른 묶음' };
		const both = { ...spare, id: 'both', name: '함께 지울 묶음', members: [{ item: far.id }] };
		const { repo, hub, act, member } = await branched([['items/site-far', far], ['sets/other', other], ['sets/both', both]]);
		await member(paper, 'spare', { add: { item: 'site-loose' } });
		await removed(hub, 'items/site-loose');
		await removed(hub, 'sets/both', paper);
		await removed(hub, 'items/site-far', paper);
		// 라이브의 테마가 그 참고를 출처로 적는다.
		await put(repo.root, ink, { ...meta, sources: [...meta.sources, { item: far.id, took: '색' }] });
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '테마의 출처');
		await expect.poll(() => act({ action: 'catchup' }), { timeout: 30_000 }).toEqual(refused(stopped,
			[removedLive, '「남는 참고」: 묶음 「빈 묶음」에서 씁니다.'], [removedHere, '「먼 참고」: 테마 「먹」에서 씁니다.']));
	});

	it('읽기 전용인 자료와, 외부 변경 때문에 쓰기를 멈춘 동안에는 지우지 않는다', async () => {
		const repo = await stocked();
		await experiment(repo.root);
		const hub = await repo.start();
		const mine = (await listed(hub, paper)).tag('items/site-loose');
		expect((await post(hub, 'experiment', { action: 'try', name: 'paper' })).status, hub.output()).toBe(200);
		expect((await remove(hub, 'items/site-loose', mine, paper)).status).toBe(403);
		expect((await restore(hub, 'items/site-loose', repo.initial, paper)).status).toBe(403);
		const example = await repo.start(join(HUB, 'examples/content'));
		expect((await remove(example, 'sets/reading-patterns', mine)).status).toBe(403);

		const memo = join(repo.root, 'decks/book/NOTES.md');
		await writeFile(memo, '손으로 적는 중');
		expect(await answer(await remove(hub, 'items/site-loose', mine))).toEqual([409, { message: '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.' }]);
		expect(await repo.head()).toBe(repo.initial);
		await rm(memo);
	});
});
