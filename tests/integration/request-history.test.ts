/** 요청의 대상은 남긴 때에 있으면 된다. 그 뒤에 지우거나 옮긴 대상이 저장·검사·반영·동기화를 막지 않는지 본다. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { hubCheck, linkContent } from '../helpers/hub-commands.ts';
import { cli, fixture, put } from './theme-fixture.ts';

type Repo = Awaited<ReturnType<typeof fixture>>;
type Segment = { id: string; beats: { at: number }[] };

const path = 'decks/book/deck.json';
const etag = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const segment = (id: string, ...beats: number[]) => ({
	id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: beats.map((at) => ({ at }))
});
const format = (deck: object) => JSON.stringify(deck, null, 2) + '\n';

/** 두 구간이 있는 덱을 허브를 켜기 전에 커밋한다. */
async function pages(repo: Repo) {
	const deck = { ...JSON.parse(await readFile(join(repo.root, path), 'utf8')), segments: [segment('first'), segment('second', 0.5)] };
	await put(repo.root, path, deck);
	await repo.git('add', path);
	await repo.git('commit', '-qm', '두 구간');
	return deck as { segments: Segment[] } & Record<string, unknown>;
}

function api(hub: Hub, base = '/api') {
	const headers = { origin: hub.url, 'content-type': 'application/json' };
	async function list() {
		const response = await fetch(hub.url + base + '/requests');
		expect(response.status, hub.output()).toBe(200);
		const rows: { id: string; file: string; raw: string; etag: string; issues: { path: string }[] }[] = (await response.json()).requests;
		return new Map(rows.map((row) => [row.id, row]));
	}
	return {
		list,
		async ask(target: object, text = '확인해 주세요.') {
			const response = await fetch(hub.url + base + '/requests', {
				method: 'POST', headers, body: JSON.stringify({ deck: 'book', target, text })
			});
			const body = await response.text();
			expect(response.status, body + hub.output()).toBe(201);
			return (JSON.parse(body) as { id: string }).id;
		},
		async answer(id: string, change: object) {
			const row = (await list()).get(id);
			if (!row) throw new Error('요청이 없습니다.');
			return fetch(hub.url + base + '/requests/decks/book/' + id, {
				method: 'PUT', headers: { ...headers, 'if-match': row.etag }, body: JSON.stringify(change)
			});
		},
		/** 편집기와 같은 요청이다. 지금 서버의 원문을 조건으로 건다. */
		async save(deck: object, operation: string) {
			const current = await (await fetch(hub.url + base + '/decks/book')).text();
			return fetch(hub.url + base + '/decks/book', {
				method: 'PUT', headers: { ...headers, 'if-match': etag(current), 'x-deck-operations': operation }, body: format(deck)
			});
		}
	};
}

it('요청대로 구간을 지우고 멈춤점을 옮긴 저장을 받고, 사라진 대상은 목록에만 알린다', async () => {
	const repo = await fixture();
	const deck = await pages(repo);
	// 바깥에서 커밋한 읽을 수 없는 요청도 관계없는 저장을 막지 않는다.
	const broken = randomUUID();
	await put(repo.root, 'library/requests/' + broken + '.json', '{"id":"중단');
	await put(repo.root, 'tsconfig.json', '{}');
	await repo.git('add', 'library/requests', 'tsconfig.json');
	await repo.git('commit', '-qm', '깨진 요청');
	const hub = await repo.start();
	const live = api(hub);
	const removed = await live.ask({ segment: 'first' });
	const marked = await live.ask({ segment: 'first', marks: [{ n: 1, region: { x: 2, y: 2, w: 5, h: 5 } }] }, '①을 확인해 주세요.');
	const moved = await live.ask({ segment: 'second', beat: 0.5 });
	const before = await live.list();
	expect(before.get(removed)?.issues).toEqual([]);
	expect(before.get(moved)?.issues).toEqual([]);

	const next = { ...deck, segments: [segment('second', 0.6)] };
	expect((await live.save(next, 'remove')).status, hub.output()).toBe(204);
	const after = await live.list();
	// 없어진 구간의 이름과 그림 자리는 지어내지 않는다. 남은 구간은 새 차례로 부른다.
	expect(after.get(removed)).toEqual({ ...before.get(removed), place: { deck: '책' }, issues: [expect.objectContaining({ path: '/target/segment' })] });
	expect(after.get(moved)).toEqual({ ...before.get(moved), place: expect.objectContaining({ deck: '책', name: 'second', number: 1 }), issues: [expect.objectContaining({ path: '/target/beat' })] });
	expect(after.get(broken)).toEqual(before.get(broken));

	// 구간이 사라진 뒤에 글에서 번호를 빼도 등록 당시의 요청과 이어진다.
	expect((await live.answer(marked, { text: '확인한 뒤 알려 주세요.' })).status, hub.output()).toBe(200);
	expect(JSON.parse((await live.list()).get(marked)!.raw).target).toEqual({ segment: 'first' });

	// 답한 뒤에도 같은 요청이다. 다음 저장과 새 요청, 다른 사본의 검사와 반영을 막지 않는다.
	for (const change of [{ status: 'doing' }, { status: 'done', reply: '지웠습니다.' }]) {
		expect((await live.answer(removed, change)).status, hub.output()).toBe(200);
	}
	expect((await live.save({ ...next, title: '고친 책' }, 'setDeck')).status, hub.output()).toBe(204);
	await live.ask({ segment: 'second', beat: 0.6 });
	await cli(hub, repo.dir, 0, 'try', 'paper');
	const root = repo.root + '.workspaces/paper';
	await put(root, path, { ...next, title: '실험의 책' });
	await cli(hub, root, 0, 'check');
	await linkContent(root);
	const checked = await hubCheck(root);
	expect(checked.code, checked.output).toBe(0);
	await cli(hub, root, 0, 'land');
	expect(JSON.parse(await readFile(join(repo.root, path), 'utf8')).title).toBe('실험의 책');
	expect(JSON.parse((await live.list()).get(removed)!.raw)).toMatchObject({ status: 'done', reply: '지웠습니다.' });

	// 없던 대상으로 바꾼 요청은 같은 id라도 새로 들인 잘못이다.
	await cli(hub, repo.dir, 0, 'try', 'wrong');
	const wrong = repo.root + '.workspaces/wrong';
	const file = 'decks/book/requests/' + removed + '.json';
	await put(wrong, file, { ...JSON.parse(await readFile(join(wrong, file), 'utf8')), target: { segment: 'lost' } });
	const head = await repo.head();
	expect(await cli(hub, wrong, 1, 'check')).toContain(file);
	await cli(hub, wrong, 1, 'land');
	expect(await repo.head()).toBe(head);
}, 300_000);

it('실험에서 남긴 요청대로 고친 판과 이름을 바꾼 덱을 반영하고, 복제한 덱에는 요청을 옮기지 않는다', async () => {
	const repo = await fixture();
	const deck = await pages(repo);
	const hub = await repo.start();
	const live = api(hub);
	await cli(hub, repo.dir, 0, 'try', 'paper');
	const root = repo.root + '.workspaces/paper';
	const id = randomUUID();
	const file = 'decks/book/requests/' + id + '.json';
	await put(root, file, { id, at: '2026-12-22T00:00:00.000Z', text: '지워 주세요.', target: { segment: 'first' }, status: 'open' });
	await cli(hub, root, 0, 'save');
	const next = { ...deck, segments: [segment('second', 0.5)] };
	await put(root, path, next);
	await cli(hub, root, 0, 'save');
	await cli(hub, root, 0, 'land');
	expect((await live.list()).get(id)).toMatchObject({ file, issues: [{ path: '/target/segment' }] });
	expect(await readFile(join(repo.root, path), 'utf8')).toBe(format(next));

	const source = await readFile(join(repo.root, path), 'utf8');
	const copied = await fetch(hub.url + '/api/decks/copy', {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' },
		body: JSON.stringify({ from: 'book', etag: etag(source) })
	});
	expect(copied.status, await copied.text() + hub.output()).toBe(201);
	expect((await repo.git('ls-tree', '-r', '--name-only', 'HEAD', 'decks/copy')).trim()).toBe('decks/copy/deck.json');
	expect((await repo.git('ls-files', 'decks/book/requests')).trim()).toBe(file);

	await cli(hub, repo.dir, 0, 'try', 'renamed');
	const renamed = repo.root + '.workspaces/renamed';
	await rename(join(renamed, 'decks/book'), join(renamed, 'decks/tome'));
	await put(renamed, 'decks/tome/deck.json', { ...next, id: 'tome' });
	await cli(hub, renamed, 0, 'land');
	expect((await live.list()).get(id)).toMatchObject({ file: 'decks/tome/requests/' + id + '.json', issues: [{ path: '/target/segment' }] });

	// 한 실험에서 남기고 지우고 이름까지 바꾼 요청은 라이브에 온 적이 없다. 옛 폴더의 이력에서 대상이 있던 판을 찾는다.
	await cli(hub, repo.dir, 0, 'try', 'chained');
	const chained = repo.root + '.workspaces/chained';
	const late = randomUUID();
	await put(chained, 'decks/tome/requests/' + late + '.json', {
		id: late, at: '2026-12-22T00:00:00.000Z', text: '지워 주세요.', target: { segment: 'second' }, status: 'open'
	});
	await cli(hub, chained, 0, 'save');
	await put(chained, 'decks/tome/deck.json', { ...next, id: 'tome', segments: [segment('third')] });
	await cli(hub, chained, 0, 'save');
	await rename(join(chained, 'decks/tome'), join(chained, 'decks/volume'));
	await put(chained, 'decks/volume/deck.json', { ...next, id: 'volume', segments: [segment('third')] });
	await cli(hub, chained, 0, 'save');
	await cli(hub, chained, 0, 'check');
	await cli(hub, chained, 0, 'land');
	const listed = await live.list();
	for (const known of [id, late]) {
		expect(listed.get(known)).toMatchObject({ file: 'decks/volume/requests/' + known + '.json', issues: [{ path: '/target/segment' }] });
	}
}, 300_000);

it('대상을 지운 뒤에도 두 기기가 그 요청을 주고받는다', async () => {
	const repo = await fixture();
	const deck = await pages(repo);
	await repo.git('push', '-q', 'origin', 'main');
	await repo.b('pull', '-q', '--ff-only');
	const id = randomUUID();
	const file = 'decks/book/requests/' + id + '.json';
	const next = { ...deck, segments: [segment('second', 0.5)] };
	for (const [name, content] of [
		[file, { id, at: '2026-12-22T00:00:00.000Z', text: '지워 주세요.', target: { segment: 'first' }, status: 'open' }], [path, next]
	] as const) {
		await put(repo.second, name, content);
		await repo.b('add', name);
		await repo.b('commit', '-qm', name);
	}
	await repo.b('push', '-q', 'origin', 'main');
	const hub = await repo.start(repo.root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repo.store });
	const live = api(hub);
	await cli(hub, repo.dir, 0, 'sync');
	expect((await live.list()).get(id)).toMatchObject({ file, issues: [{ path: '/target/segment' }] });

	// 이 기기에서 남기고 지운 대상은 원격에 없던 요청이라 이력으로 가린다.
	const own = await live.ask({ segment: 'second', beat: 0.5 });
	expect((await live.save({ ...next, segments: [segment('second')] }, 'setBeats')).status, hub.output()).toBe(204);
	expect((await live.list()).get(own)?.issues).toHaveLength(1);
	// 올리기 전에 덱의 이름까지 바꿨다. 원격에는 옛 경로로도 없던 요청이다.
	await cli(hub, repo.dir, 0, 'try', 'renamed');
	const renamed = repo.root + '.workspaces/renamed';
	await rename(join(renamed, 'decks/book'), join(renamed, 'decks/tome'));
	await put(renamed, 'decks/tome/deck.json', { ...next, id: 'tome', segments: [segment('second')] });
	await cli(hub, renamed, 0, 'land');
	await cli(hub, repo.dir, 0, 'sync');
	expect((await repo.bare('rev-parse', 'main')).trim()).toBe(await repo.head());
	expect((await live.list()).get(own)).toMatchObject({ file: 'decks/tome/requests/' + own + '.json', issues: [{ path: '/target/beat' }] });
}, 300_000);

it('명령으로 따라잡으면 그 실험을 연 화면의 세 목록이 다시 읽는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	await cli(hub, repo.dir, 0, 'try', 'paper');
	const root = repo.root + '.workspaces/paper';
	const git = gitIn(root);
	const work = hub.url + '/w/paper';
	expect((await fetch(work + '/decks.json')).status, hub.output()).toBe(200);
	const response = await fetch(work + '/events', { signal: AbortSignal.timeout(150_000) });
	const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	let text = '';
	const done = (async () => {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) return;
			text += chunk.value;
		}
	})().catch(() => undefined);
	repo.close.push(async () => {
		await reader.cancel();
		await done;
	});
	const lists = ['library', 'decks', 'request-list'];
	const heard = () => lists.filter((name) => text.includes('event: ' + name + '\n'));
	await expect.poll(() => text, { timeout: 10_000 }).toContain('event: build\n');

	// 라이브의 요청만 받아 온다. 덱 파일이 그대로라 파일 감시는 알리지 않는다.
	const id = await api(hub).ask({ segment: 'first' });
	text = '';
	await cli(hub, root, 0, 'catchup');
	expect((await git('ls-files', 'decks/book/requests')).trim()).toBe('decks/book/requests/' + id + '.json');
	await expect.poll(heard, { timeout: 10_000 }).toEqual(lists);
	expect((await api(hub, '/api/w/paper').list()).get(id)?.issues).toEqual([]);

	// 충돌을 푸는 동안의 파일과, 푼 뒤의 커밋도 각각 알린다.
	const deck = JSON.parse(await readFile(join(repo.root, path), 'utf8'));
	expect((await api(hub).save({ ...deck, title: '라이브' }, 'setDeck')).status, hub.output()).toBe(204);
	await writeFile(join(root, path), format({ ...deck, title: '실험' }));
	await cli(hub, root, 0, 'save');
	text = '';
	await cli(hub, root, 1, 'catchup');
	await expect.poll(heard, { timeout: 10_000 }).toEqual(lists);
	await cli(hub, root, 0, 'resolve', path, '--ours');
	text = '';
	await cli(hub, root, 0, 'save');
	await expect.poll(heard, { timeout: 10_000 }).toEqual(lists);
}, 300_000);

it('새 요청은 바뀐 글을 거절하고 기존 물체는 원본 변경을 알리되 답·완료와 덱 저장을 허용한다', async () => {
	const repo = await fixture();
	const deck = await pages(repo);
	const hub = await repo.start();
	const live = api(hub);
	const region = { x: 2, y: 4, w: 120, h: 40 };
	const target = { segment: 'first', marks: [{ n: 1, region, object: { name: '글', from: '/title', data: { text: 'first' } } }] };
	const id = await live.ask(target);
	// 직접 붙인 이름표라서 data에 비교할 값이 없다. 저장한 커밋의 덱 원문이 필요하다.
	const opaque = await live.ask({ segment: 'first', object: { name: '문구', from: '/title' }, region });
	const before = await live.list();
	const changed = { ...deck, segments: [{ ...segment('first'), props: { title: '새 제목' } }, segment('second', 0.5)] };
	expect((await live.save(changed, 'setProps')).status, hub.output()).toBe(204);
	const head = await repo.head();
	const post = (target: object) => fetch(hub.url + '/api/requests', {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' },
		body: JSON.stringify({ deck: 'book', target, text: '①을 키워 주세요.' })
	});
	const refused = await post(target);
	expect(refused.status).toBe(422);
	expect(await refused.json()).toMatchObject({
		message: expect.stringContaining('다시 선택'), issues: [{ rule: 'request-target', path: '/target/marks/0/object/from' }]
	});
	expect((await post({ segment: 'first', marks: [{ n: 1, region }], reference: {
		segment: 'first', revision: head, canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }]
	} })).status).toBe(422);
	expect(await repo.head()).toBe(head);
	const rows = await live.list();
	expect(rows.size).toBe(2);
	for (const [key, path] of [[id, '/target/marks/0/object/from'], [opaque, '/target/object/from']]) {
		expect(rows.get(key)?.raw).toBe(before.get(key)?.raw);
		expect(rows.get(key)?.issues).toMatchObject([{ rule: 'request-target', path }]);
		const shown = await cli(hub, repo.root, 0, 'request', 'show', key, '--json');
		expect(JSON.parse(shown)).toMatchObject({ id: key, issues: [{ path }] });
		expect((await live.answer(key, { status: 'doing' })).status).toBe(200);
		expect((await live.answer(key, { status: 'done', reply: '수정했습니다.' })).status).toBe(200);
	}
	expect((await live.save({ ...changed, segments: [segment('second', 0.5)] }, 'remove')).status).toBe(204);
}, 150_000);

it('실험에 요청을 저장한 뒤 원본 글이 바뀌어도 반영은 성공하고 요청에는 진단만 남는다', async () => {
	const repo = await fixture();
	const deck = await pages(repo);
	const hub = await repo.start();
	await cli(hub, repo.dir, 0, 'try', 'paper');
	const root = repo.root + '.workspaces/paper';
	const id = await api(hub, '/api/w/paper').ask({ segment: 'first', object: { name: '글', from: '/title', data: { text: 'first' } } });
	await put(root, path, { ...deck, segments: [{ ...segment('first'), props: { title: '고친 제목' } }, segment('second', 0.5)] });
	await cli(hub, root, 0, 'save');
	await cli(hub, root, 0, 'check');
	await cli(hub, root, 0, 'land');
	expect((await api(hub).list()).get(id)?.issues).toMatchObject([{ path: '/target/object/from' }]);
}, 150_000);
