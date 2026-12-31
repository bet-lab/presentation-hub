/** 편집 이력과 저장 클라이언트의 공개 면에서 빌드한 허브를 거쳐 Git까지 왕복한다. */
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { expect, it, vi } from 'vitest';
import steps from '../../skills/authoring-decks/examples/scenes/steps-path/scene.ts';
import title from '../../src/scenes/title/scene.ts';
import {
	createDeckFile, createDeckSave, edit, formatDeck, moveDecks, openDeckText, redo, startHistory, undo,
	type DeckSaveState, type EditHistory, type EditJson, type SaveOperation, type SceneMetaListJson
} from '../../src/slices/deck-editing/index.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { binary, book, experiment, fixture, interrupt, original, path } from './deck-save-fixture.ts';
import { cli, post } from './theme-fixture.ts';

type Repo = Awaited<ReturnType<typeof fixture>>;
type Options = { id?: string; workspace?: string; scenes?: SceneMetaListJson };

/** Node에서 브라우저가 붙이는 절대 주소와 출처만 채운다. 재시작하면 같은 덱을 새 포트에서 연다. */
function connection(current: () => Hub): typeof fetch {
	return async (url, init) => {
		const origin = current().url;
		const headers = new Headers(init?.headers);
		headers.set('origin', origin);
		return fetch(new URL(String(url), origin), { ...init, headers });
	};
}

async function tab(repo: Repo, request: typeof fetch, options: Options = {}) {
	const { id = 'book', workspace, scenes = { scenes: [sceneMeta(title)] } } = options;
	let history: EditHistory;
	let state: DeckSaveState;
	const puts: number[] = [];
	const save = createDeckSave({
		id, workspace, format: formatDeck,
		parse(text) {
			const result = openDeckText({ id, text }, scenes);
			return result.ok ? result.deck : null;
		},
		replace(deck) { history = startHistory(deck); },
		publish(next) { state = next; },
		async request(address, init) {
			const response = await request(address, init);
			if (init?.method === 'PUT') puts.push(response.status);
			return response;
		}
	});
	repo.close.push(async () => save.dispose());
	await save.refresh();
	expect(save.savedTag).toBeTruthy();
	function change(op: EditJson | 'undo' | 'redo') {
		const result = op === 'undo' ? undo(history, scenes) : op === 'redo' ? redo(history, scenes) : edit(history, op, scenes);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		const name: SaveOperation = typeof op === 'string' ? op : op.kind;
		expect(save.confirm(name, result.history.deck)).toBe(true);
		history = result.history;
	}
	return {
		save, change, puts,
		adopt(next: EditHistory) { history = next; },
		get state() { return state; },
		get history() { return history; },
		choice() {
			if (state.conflict === null) throw new Error('충돌 후 새 선택이 필요합니다.');
			return state.conflict;
		}
	};
}

/** 한 구독에서 첫 인사와 덱·요청 변경을 구분한다. 응답 조각과 이벤트의 경계가 다를 수 있다. */
async function listen(repo: Repo, hub: Hub) {
	const response = await fetch(hub.url + '/events', { signal: AbortSignal.timeout(90_000) });
	const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader || !response.ok) throw new Error('덱 알림을 열 수 없습니다.');
	repo.close.push(() => reader.cancel());
	let buffer = '';
	let revision = '';
	const next = async (expected: 'decks' | 'requests' = 'decks') => {
		for (;;) {
			const end = buffer.indexOf('\n\n');
			if (end < 0) {
				const chunk = await reader.read();
				if (chunk.done) throw new Error('저장 알림 전에 연결이 끊겼습니다.');
				buffer += chunk.value;
				continue;
			}
			const event = /^event: (decks|requests)\ndata: (.+)$/m.exec(buffer.slice(0, end));
			buffer = buffer.slice(end + 2);
			if (!event) continue;
			const { tags = {}, ...value } = JSON.parse(event[2]);
			if (event[1] === 'requests') {
				expect(expected).toBe('requests');
				return value;
			}
			expect(tags).toBeTypeOf('object');
			expect(value).toEqual({ revision: expect.any(String) });
			if (revision === value.revision) continue;
			expect(expected).toBe('decks');
			revision = value.revision;
			return;
		}
	};
	await next();
	return next;
}

it('분할·이동·되돌리기를 덱 알림으로 다른 탭이 읽고 자기 알림에는 이력을 지킨다', async () => {
	const repo = await fixture();
	await cp(join(HUB, 'skills/authoring-decks/examples/scenes'), join(repo.root, 'scenes'), { recursive: true });
	await repo.git('add', 'scenes');
	await repo.git('commit', '-qm', '나눌 수 있는 장면');
	const before = await repo.head();
	const hub = await repo.start();
	const request = connection(() => hub);
	const options = { scenes: { scenes: [sceneMeta(steps), sceneMeta(title)] } };
	const author = await tab(repo, request, options);
	const viewer = await tab(repo, request, options);
	const changed = await listen(repo, hub);
	author.change({ kind: 'insert', index: 1, id: 'b', scene: 'steps-path', seed: 9, props: { title: '두 걸음', steps: ['앞', '뒤'] } });
	author.change({ kind: 'split', id: 'b', at: 0.5, newId: 'c', part: 'steps' });
	author.change({ kind: 'move', ids: ['b'], index: 0 });
	const local = author.history;
	expect(author.save.savedTag).toBeNull();
	await author.save.flush();
	await changed();
	await Promise.all([viewer.save.refresh(), author.save.refresh()]);
	expect(author.history).toBe(local);
	expect(viewer.history.deck).toEqual(local.deck);
	expect(viewer.history.deck.segments).toMatchObject([
		{ id: 'b', part: 'steps', range: [0, 0.5] }, { id: 'a' }, { id: 'c', part: 'steps', range: [0.5, 1] }
	]);
	expect(viewer.history.past).toEqual([]);
	expect(viewer.save.savedTag).toBe(author.save.savedTag);
	author.change('undo');
	author.change('redo');
	expect(author.save.savedTag).toBe(viewer.save.savedTag);
	author.change('undo');
	author.change('undo');
	author.change('undo');
	await author.save.flush();
	await changed();
	await viewer.save.refresh();
	expect(viewer.history.deck).toEqual(book);
	expect((await tab(repo, request, options)).history.deck).toEqual(book);
	expect(author.puts).toEqual([204, 204]);
	expect((await repo.git('log', '--format=%s', before + '..HEAD')).trim().split('\n')).toEqual([
		'덱 book 저장 (undo ×3)', '덱 book 저장 (insert, split, move)'
	]);
}, 120_000);

it('덱을 저장하는 사이 명령으로 답해도 편집 이력과 발표 판을 지키고, 요청 대상을 지우면 요청은 원문대로 남는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const request = connection(() => hub);
	const sent = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const author = await tab(repo, async (url, init) => {
		if (init?.method === 'PUT') {
			sent.resolve();
			await resume.promise;
		}
		return request(url, init);
	});
	const publication = async () => {
		const response = await request('/decks.json');
		expect(response.status, hub.output()).toBe(200);
		const { generation, revision } = await response.json();
		expect(generation).toMatch(/^[a-f0-9]{16}$/);
		expect(revision).toEqual(expect.any(String));
		return { generation, revision };
	};
	const before = await publication();
	const changed = await listen(repo, hub);
	const created = await request('/api/requests', {
		method: 'POST', headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ deck: book.id, target: { segment: 'a' }, text: '제목을 확인해 주세요.' })
	});
	expect(created.status, hub.output()).toBe(201);
	const pin = await created.json();
	const notice = { deck: book.id, id: pin.id };
	expect(await changed('requests')).toEqual(notice);
	const file = 'decks/book/requests/' + pin.id + '.json';
	const reply = '제목을 확인했습니다.';
	author.change({ kind: 'setNotes', id: 'a', notes: '작성 중인 노트' });
	const draft = author.history;
	const sending = author.save.flush();
	try {
		await sent.promise;
		await cli(hub, repo.root, 0, 'request', 'reply', book.id, pin.id, '--revision', created.headers.get('etag')!.slice(1, -1), '--reply', reply);
		expect(await changed('requests')).toEqual(notice);
		expect(await publication()).toEqual(before);
		expect(author.history).toBe(draft);
		expect(await repo.git('show', 'HEAD:' + path)).toBe(original);
		expect((await repo.git('diff', '--name-only', repo.initial, 'HEAD')).trim()).toBe(file);
	} finally {
		resume.resolve();
		await sending;
	}
	expect(author.puts).toEqual([204]);
	await changed();
	await author.save.refresh();
	expect(author.history).toBe(draft);
	expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('3');
	expect((await repo.git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(path);
	expect(await repo.git('show', 'HEAD:' + path)).toBe(formatDeck(draft.deck));
	const raw = await readFile(join(repo.root, file), 'utf8');
	expect(JSON.parse(raw)).toEqual({ ...pin, status: 'done', reply });

	author.change({ kind: 'remove', ids: ['a'] });
	await author.save.flush();
	expect(author.puts, hub.output()).toEqual([204, 204]);
	expect(author.state.pending).toBe(0);
	expect((await repo.git('diff', '--name-only', 'HEAD^', 'HEAD')).trim()).toBe(path);
	expect(await repo.git('show', 'HEAD:' + path)).toBe(formatDeck(author.history.deck));
	expect(await readFile(join(repo.root, file), 'utf8')).toBe(raw);
	const listed = await (await request('/api/requests')).json();
	expect(listed.requests).toMatchObject([{ file, raw, issues: [{ file, path: '/target/segment' }] }]);
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

it('두 탭이 같은 판을 저장하면 한 탭만 쓰고, 확인한 덮어쓰기 사이의 재변경은 다시 선택한다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const request = connection(() => hub);
	const left = await tab(repo, request);
	const right = await tab(repo, request);
	left.change({ kind: 'setDeck', title: '왼쪽' });
	right.change({ kind: 'setDeck', title: '오른쪽' });
	await Promise.all([left.save.flush(), right.save.flush()]);
	const [winner, other] = left.save.savedTag ? [left, right] : [right, left];
	expect(winner.puts).toEqual([204]);
	expect(other.puts).toEqual([412]);
	expect(other.state).toMatchObject({ pending: 1, label: '저장 못 함' });
	const draft = other.history;
	const choice = other.choice();
	winner.change({ kind: 'setDeck', title: '다시 바뀜' });
	await winner.save.flush();
	await other.save.overwrite(choice);
	expect(other.puts).toEqual([412, 412]);
	expect(other.history).toBe(draft);
	expect(other.choice()).not.toBe(choice);
	await other.save.reload(choice);
	expect(other.history).toBe(draft);
	expect(await repo.git('show', 'HEAD:' + path)).toBe(formatDeck(winner.history.deck));
	await other.save.overwrite(other.choice());
	expect(other.puts).toEqual([412, 412, 204]);
	expect(other.state).toMatchObject({ pending: 0, conflict: null, label: '저장됨' });
	winner.change({ kind: 'setDeck', title: '보류' });
	await winner.save.refresh();
	expect(winner.history.deck.title).toBe('보류');
	await winner.save.reload(winner.choice());
	expect(winner.history).toEqual(startHistory(draft.deck));
	expect(winner.puts).toEqual([204, 204]);
	expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('3');
}, 120_000);

it('브랜치 이동 직후 PUT 응답을 잃으면 재시작한 서버에서 원문을 확인하고 이후 연산만 저장한다', async () => {
	const repo = await fixture();
	let hub = await repo.start(interrupt('after', 'main'));
	const request = connection(() => hub);
	const writer = await tab(repo, request);
	writer.change({ kind: 'setDeck', title: '응답을 잃은 판' });
	const sent = formatDeck(writer.history.deck);
	const saving = writer.save.flush();
	writer.change({ kind: 'setNotes', id: 'a', notes: '전송 중 작성' });
	await saving;
	expect(writer.state).toMatchObject({ pending: 2, label: '저장 못 함' });
	expect(await repo.git('show', 'HEAD:' + path)).toBe(sent);
	expect(await readFile(join(repo.root, path), 'utf8')).toBe(original);
	writer.change({ kind: 'setNotes', id: 'a', notes: '연결을 기다리며 작성' });
	hub = await repo.start();
	await writer.save.retry();
	expect(writer.state).toMatchObject({ pending: 0, conflict: null, label: '저장됨' });
	expect(writer.puts).toEqual([204]);
	expect((await tab(repo, request)).history.deck).toEqual(writer.history.deck);
	expect((await repo.git('log', '--format=%s', repo.initial + '..HEAD')).trim().split('\n')).toEqual([
		'덱 book 저장 (setNotes ×2)', '덱 book 저장 (setDeck)'
	]);
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

/** 원본의 이력과 받는 덱의 저장기를 요청 하나로 함께 바꾼다. 보내는 사이 할 일은 시험이 끼운다. */
async function sending(author: Awaited<ReturnType<typeof tab>>, receiver: Awaited<ReturnType<typeof tab>>, request: typeof fetch, during = async () => {}) {
	const moved = edit(author.history, { kind: 'remove', ids: [author.history.deck.segments[0].id] }, { scenes: [sceneMeta(title)] });
	if (!moved.ok) throw new Error(JSON.stringify(moved.errors));
	const to = { id: receiver.history.deck.id, etag: receiver.save.savedTag ?? '' };
	const next = { ...receiver.history.deck, segments: author.history.deck.segments.slice(0, 1).map((row) => ({ ...row, id: 'received' })) };
	const states: string[] = [];
	const done = await author.save.transfer(moved.history.deck, async (etag) => {
		const outcome = await moveDecks({
			id: author.history.deck.id, etag, to, count: 1, undo: false, from: moved.history.deck, deck: next,
			signal: AbortSignal.timeout(60_000), request
		});
		states.push(outcome.state);
		await during();
		return outcome.state === 'moved' ? outcome.from : null;
	}, () => author.adopt(moved.history));
	return { done, states, from: moved.history.deck, to: next };
}

it('덱을 옮긴 답보다 알림이 먼저 와도 이력이 남고, 받는 덱의 탭은 새 구간을 읽는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const request = connection(() => hub);
	const author = await tab(repo, request);
	const receiver = await tab(repo, request, { id: 'article' });
	const first = author.history.deck;
	const next = await listen(repo, hub);
	const sent = await sending(author, receiver, request, async () => {
		await next();
		await author.save.refresh();
		expect(author.state).toMatchObject({ label: '저장 중', writable: false });
	});
	expect([sent.done, sent.states]).toEqual([true, ['moved']]);
	await vi.waitFor(() => expect(author.state).toMatchObject({ pending: 0, label: '저장됨', writable: true }));
	await receiver.save.refresh();
	expect(receiver.history.deck).toEqual(sent.to);
	expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('1');
	author.change('undo');
	expect(author.history.deck).toEqual(first);
	await author.save.flush();
	expect(author.puts).toEqual([204]);
	expect(await repo.git('show', 'HEAD:' + path)).toBe(formatDeck(first));
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

it('브랜치를 옮긴 직후 이동의 답을 잃으면 다시 보내지 않고, 서버가 돌아온 뒤 두 덱의 판을 읽는다', async () => {
	const repo = await fixture();
	let hub = await repo.start(interrupt('after', 'main'));
	const request = connection(() => hub);
	const author = await tab(repo, request);
	const receiver = await tab(repo, request, { id: 'article' });
	const kept = author.history;
	const sent = await sending(author, receiver, request);
	expect([sent.done, sent.states]).toEqual([false, ['unknown']]);
	expect(author.history).toBe(kept);
	expect(author.save.savedTag).toBeNull();
	expect(author.state).toMatchObject({ label: '저장 못 함', error: expect.any(String) });
	hub = await repo.start();
	await Promise.all([author.save.refresh(), receiver.save.refresh()]);
	expect(author.history).toEqual(startHistory(sent.from));
	expect(receiver.history.deck).toEqual(sent.to);
	expect(author.state).toMatchObject({ pending: 0, label: '저장됨', error: null });
	expect(author.puts).toEqual([]);
	expect((await repo.git('rev-list', '--count', repo.initial + '..HEAD')).trim()).toBe('1');
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

it('실험에서 만든 새 덱과 폴더 복제는 실험에만 남고 인계되면 저장 권한을 다시 읽는다', async () => {
	const repo = await fixture();
	const tree = await experiment(repo.root);
	const hub = await repo.start();
	const request = connection(() => hub);
	const workspace = 'paper';
	const address = { workspace, request, signal: AbortSignal.timeout(90_000) };
	const source = await tab(repo, request, { workspace });
	const etag = source.save.savedTag;
	if (!etag) throw new Error('원본 태그를 받지 못했습니다.');
	const deck = { ...book, id: 'blank', segments: [] };
	const created = await createDeckFile({ ...address, id: 'blank', source: { deck } });
	const blank = await tab(repo, request, { id: 'blank', workspace });
	expect(created).toEqual({ ok: true, etag: blank.save.savedTag });
	expect(blank.history.deck).toEqual(deck);
	const input = { ...address, id: 'copy', source: { from: 'book', etag } };
	const copied = await createDeckFile(input);
	const copy = await tab(repo, request, { id: 'copy', workspace });
	expect(copied).toEqual({ ok: true, etag: copy.save.savedTag });
	expect(copy.history.deck).toEqual({ ...book, id: 'copy', title: '책 사본', derivedFrom: 'book' });
	expect(await readFile(join(tree.root, 'decks/copy/notes/appendix.dat'))).toEqual(binary);
	expect((await createDeckFile(input)).ok).toBe(false);
	expect((await post(hub, 'experiment', { action: 'try', name: workspace })).status).toBe(200);
	await copy.save.refresh();
	expect(copy.state.writable).toBe(false);
	expect(copy.save.confirm('setDeck', { ...copy.history.deck, title: '인계 뒤' })).toBe(false);
	expect((await gitIn(tree.root)('log', '-2', '--format=%s')).trim().split('\n')).toEqual([
		'덱 copy 복제 (원본 book)', '덱 blank 생성'
	]);
	expect(await repo.head()).toBe(repo.initial);
}, 120_000);
