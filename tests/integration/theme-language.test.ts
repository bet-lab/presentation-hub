/** 덱의 언어와 맞지 않는 테마로 새 덱을 만드는 요청만 거절하고 저장과 반영은 받는지, 언어를 적지 않은 파일이 그대로 남는지 빌드한 허브와 실제 Git으로 본다. */
import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Hub } from '../helpers/hub.ts';
import { cli, fixture, ink, meta, old, put } from './theme-fixture.ts';

const REFUSED = '‘먹’ 테마는 한국어만 지원해 영어 덱에 적용할 수 없습니다. 쓸 수 있는 테마: default';
const deckFile = (id: string) => `decks/${id}/deck.json`;
const segment = (title: string) => ({ id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
const deck = (id: string, over: object = {}) =>
	({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', ...over, segments: [segment('Cooling load')] });
type Deck = ReturnType<typeof deck> & { language?: string };

/** 덱 하나를 읽은 태그로 고쳐 저장한다. */
async function save(hub: Hub, id: string, edit: (deck: Deck) => object, operations = 'setDeck', space = '') {
	const url = `${hub.url}/api${space}/decks/${id}`;
	const read = await fetch(url);
	return fetch(url, {
		method: 'PUT', body: JSON.stringify(edit(await read.json())),
		headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': read.headers.get('etag') ?? '', 'x-deck-operations': operations }
	});
}

async function prepared() {
	const repo = await fixture();
	await put(repo.root, ink, { ...meta, languages: ['ko'] });
	await put(repo.root, deckFile('english'), deck('english', { language: 'en' }));
	await put(repo.root, deckFile('kept'), deck('kept', { theme: 'ink', language: 'en' }));
	await put(repo.root, deckFile('both'), deck('both', { language: 'mixed' }));
	await put(repo.root, deckFile('unset'), deck('unset'));
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '언어가 다른 덱');
	const text = (path: string, root = repo.root) => readFile(join(root, path), 'utf8');
	return { ...repo, text };
}

describe('덱의 언어와 테마의 저장', { timeout: 150_000 }, () => {
	it('덱의 저장은 언어 때문에 거절하지 않고, 맞지 않는 테마로 새 덱을 만드는 요청만 거절한다', async () => {
		const repo = await prepared();
		const hub = await repo.start();
		const accept = async (id: string, edit: (deck: Deck) => object, operations?: string) => {
			const answer = await save(hub, id, edit, operations);
			expect(answer.status, operations + await answer.text()).toBe(204);
		};
		// 테마를 고른 직후 언어를 바꾸면 두 편집이 한 번에 저장된다. 되돌리기와 다시 실행, 지난 판 복원도 같은 길이다
		await accept('unset', (current) => ({ ...current, theme: 'ink', language: 'en' }), 'setDeck,setDeck');
		expect(JSON.parse(await repo.text(deckFile('unset')))).toMatchObject({ theme: 'ink', language: 'en' });
		for (const operations of ['setDeck', 'undo', 'redo', 'restoreDeck']) {
			await accept('english', (current) => ({ ...current, theme: 'ink' }), operations);
			await accept('english', (current) => ({ ...current, theme: 'default' }));
		}
		// 슬라이드를 옮기는 저장도 두 덱의 내용을 통째로 받는다
		const read = async (id: string) => {
			const answer = await fetch(`${hub.url}/api/decks/${id}`);
			return { etag: answer.headers.get('etag') ?? '', deck: await answer.json() };
		};
		const [from, to] = [await read('both'), await read('english')];
		const moved = await fetch(hub.url + '/api/decks/both/move', {
			method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': from.etag },
			body: JSON.stringify({
				to: { id: 'english', etag: to.etag }, count: 1, undo: false, from: { ...from.deck, segments: [] },
				deck: { ...to.deck, theme: 'ink', segments: [...to.deck.segments, { ...segment('Moved'), id: 'second' }] }
			})
		});
		expect(moved.ok, await moved.text()).toBe(true);
		expect(JSON.parse(await repo.text(deckFile('english')))).toMatchObject({ theme: 'ink', language: 'en' });

		const made = async (body: object) => fetch(hub.url + '/api/decks/fresh', {
			method: 'POST', body: JSON.stringify(body), headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' }
		});
		const head = await repo.head();
		const blank = await made({ deck: deck('fresh', { theme: 'ink', language: 'en' }) });
		expect([blank.status, await blank.text()]).toEqual([422, expect.stringContaining(REFUSED)]);
		expect(await repo.head()).toBe(head);
		// 복제한 덱은 원본의 테마를 그대로 쓴다
		const copied = await made({ from: 'kept', etag: (await read('kept')).etag });
		expect(copied.status, await copied.text()).toBe(201);
	});

	it('언어를 적지 않은 덱과 테마는 다른 칸을 저장해도 나머지 바이트가 그대로이고, 정했다가 되돌린 덱은 처음과 같다', async () => {
		const repo = await prepared();
		await put(repo.root, old, { v: 1, id: 'old', name: '앞 테마', status: 'adopted', sources: [], reinterpret: [] });
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '앞 테마의 기록');
		const hub = await repo.start();
		const before = { deck: await repo.text(deckFile('unset')), theme: await repo.text(old) };
		expect((await save(hub, 'unset', (current) => ({ ...current, title: '새 제목' }))).status).toBe(204);
		expect(await repo.text(deckFile('unset'))).toBe(before.deck.replace('"title": "unset"', '"title": "새 제목"'));
		expect((await save(hub, 'unset', (current) => ({ ...current, title: 'unset', language: 'ko' }))).status).toBe(204);
		expect(await repo.text(deckFile('unset'))).toContain('"language": "ko"');
		expect((await save(hub, 'unset', (current) => ({ ...current, language: undefined }))).status).toBe(204);
		expect(await repo.text(deckFile('unset'))).toBe(before.deck);

		const patch = async (body: object) => {
			const url = hub.url + '/api/themes/old';
			const etag = (await fetch(url)).headers.get('etag') ?? '';
			const answer = await fetch(url, { method: 'PUT', body: JSON.stringify(body), headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': etag } });
			expect(answer.status, await answer.text()).toBe(204);
		};
		await patch({ status: 'candidate' });
		expect(await repo.text(old)).toBe(before.theme.replace('"adopted"', '"candidate"'));
		await patch({ languages: ['en'] });
		expect(JSON.parse(await repo.text(old))).toEqual({ ...JSON.parse(before.theme), status: 'candidate', languages: ['en'] });
	});

	it('실험의 덱은 테마가 언어와 맞지 않거나 파일 이름이 바뀌었어도 반영한다', async () => {
		const repo = await prepared();
		const hub = await repo.start();
		await cli(hub, repo.dir, 0, 'try', 'language');
		const draft = repo.root + '.workspaces/language';
		await put(draft, deckFile('english'), deck('english', { language: 'en', theme: 'ink' }));
		await rename(join(draft, 'decks/kept'), join(draft, 'decks/renamed'));
		await put(draft, deckFile('renamed'), deck('renamed', { language: 'en', theme: 'ink' }));
		await cli(hub, draft, 0, 'land');
		expect(JSON.parse(await repo.text(deckFile('english'))).theme).toBe('ink');
		expect(JSON.parse(await repo.text(deckFile('renamed')))).toMatchObject({ language: 'en', theme: 'ink' });
	});
});
