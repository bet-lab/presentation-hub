/** 격리한 Git과 실제 저장·조회 경로에서 요청의 작성자와 편집한 구간을 대조한다. */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, copyFile, link, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { expect, it } from 'vitest';
import { requestApi } from '../../src/apps/requests.server.ts';
import { edited, HUB_EMAIL, HUB_NAME } from '../../src/platform/editor.server.ts';
import title from '../../src/scenes/title/scene.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deck, name, openChanges, segment } from './changes-fixture.ts';
import { fixture, format, path } from './deck-save-fixture.ts';
import { fixture as libraryFixture, put, site } from './theme-fixture.ts';

const origin = 'http://127.0.0.1:3679';
const proxy = { 'x-forwarded-for': '100.64.0.7', 'tailscale-user-name': 'Reader' };
const first = { ...proxy, 'tailscale-user-login': 'one@example.invalid' };
const second = { ...proxy, 'tailscale-user-login': 'two@example.invalid' };
const draft = { deck: 'book', text: '제목을 줄여 주세요.', target: { segment: 'a' } };
const local = { id: 'local', name: '로컬 작성' };

/** 같은 출처에서 온 요청을 실제 hooks와 같은 저자 범위에서 실행한다. */
function call(
	handle: (request: Request) => Promise<Response>, headers: Record<string, string>, method = 'GET', body?: object, search = '?inbox=1'
) {
	const request = new Request(origin + '/api/requests' + search, {
		headers: { origin, 'content-type': 'application/json', ...headers }, method, body: body && JSON.stringify(body)
	});
	return edited(request, () => handle(request));
}

async function service(root: string, close: (() => Promise<void>)[]) {
	const scenes = async () => ({ scenes: [sceneMeta(title)] });
	const writes = createWriteService({ hubRoot: HUB, contentRoot: root }, {
		readCheckout, listWorkspaces, validate: async () => true,
		decks: { ...deckSaveApi(scenes, scenes), workspaceChanged() {}, workspaceSaved() {} },
		requests: { ...requestApi(HUB), eventRevision: () => 'seen', changed() {}, workspaceChanged() {}, workspaceListChanged() {} }
	}, { testResources: false, localOrigin: origin });
	close.push(writes.close);
	await writes.ready;
	return writes;
}

/** 두 슬라이드와 허브가 발급하지 않은 기존 요청이 있는 라이브를 연다. */
async function open() {
	const repo = await fixture();
	const old = randomUUID();
	await put(repo.root, path, deck(segment('a'), segment('b')));
	await put(repo.root, 'decks/book/requests/' + old + '.json', {
		id: old, at: '2026-12-01T00:00:00Z', target: draft.target, text: draft.text, status: 'open'
	});
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '요청 등록 ' + old);
	const writes = await service(repo.root, repo.close);
	const list = (request: Request) => writes.requests(request, {});
	/** 개인화 응답을 읽되 이벤트가 도착한 판과 캐시 금지도 함께 확인한다. */
	async function inbox(who: Record<string, string>) {
		const response = await call(list, who);
		expect(response.status).toBe(200);
		expect(response.headers.get('x-hub-event-revision')).toBe('seen');
		expect(response.headers.get('cache-control')).toBe('no-store');
		const body = await response.json();
		expect(JSON.stringify(body)).not.toContain('@example.invalid');
		return {
			viewer: body.viewer, row: (id: string, deck?: string) => body.requests.find(
				(row: { id: string; deck: string | null }) => row.id === id && (deck === undefined || row.deck === deck)
			)
		};
	}
	/** 클라이언트가 쓸 수 있는 칸만 보내고 발급한 번호를 받는다. */
	async function post(who: Record<string, string>, target = draft) {
		const response = await call(list, who, 'POST', target);
		expect(response.status).toBe(201);
		const { id }: { id: string } = await response.json();
		return id;
	}
	/** 직전 덱과 태그를 대조하는 편집기 저장이다. */
	async function save(who: Record<string, string>, content: object, id = 'book') {
		const handle = (request: Request) => writes.decks(request, { id });
		const tag = (await call(handle, {})).headers.get('etag') ?? '';
		expect((await call(handle, { ...who, 'if-match': tag }, 'PUT', content)).status).toBe(204);
	}
	return { ...repo, old, list, writes, post, inbox, save };
}

/** 격리한 저장소에 오늘의 계정 표식이 없던 단건·묶음 등록을 남긴다. */
async function register(root: string, author: string, { ids = [randomUUID()], body = '', email = HUB_EMAIL, committer = HUB_NAME } = {}) {
	const git = gitIn(root, {
		GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: committer, GIT_COMMITTER_EMAIL: HUB_EMAIL
	});
	for (const id of ids) {
		await put(root, 'decks/book/requests/' + id + '.json', {
			id, at: '2026-12-02T00:00:00Z', target: draft.target, text: draft.text, status: 'open'
		});
	}
	await git('add', '-A');
	await git('commit', '-qm', (ids.length === 1 ? '요청 등록 ' + ids[0] : '요청 ' + ids.length + '개 등록') + body);
	return { ids, commit: (await git('rev-parse', 'HEAD')).trim() };
}

it('옛 등록의 이름은 답변 뒤에도 남고 공용 저자의 지정은 등록 커밋과 번호가 모두 맞아야 한다', async () => {
	const { root, inbox, git, post, writes } = await open();
	const verified = await post(first);
	const named = await register(root, 'E\u0301quipe@example.invalid');
	const batch = await register(root, HUB_NAME, { ids: [randomUUID(), randomUUID(), randomUUID()] });
	const [id] = named.ids;
	const [assigned, missing, invalid] = batch.ids;
	const file = join(root, '.git/hub-legacy-requesters.json');
	expect((await inbox(first)).row(assigned).requester).toBeNull();
	expect(existsSync(file)).toBe(false);
	await writeFile(file, JSON.stringify({
		[named.commit]: { [id]: 'Other', [missing]: 'Other' },
		[batch.commit]: { [assigned]: 'Équipe', [invalid]: { name: 'Other' } }
	}), { mode: 0o600 });
	const rows = await inbox(first);
	const person = { id: 'legacy:4af42e8cb4ec03ec1202ac9937d151d3c3399536acdd17aae860e38b30b26e52', name: 'Équipe' };
	expect(rows.row(id).requester).toEqual({ ...person, source: 'git' });
	expect(rows.row(assigned).requester).toEqual({ ...person, source: 'assigned' });
	expect(rows.row(missing).requester).toBeNull();
	expect(rows.row(invalid).requester).toBeNull();
	expect(rows.row(verified).requester).toEqual(rows.viewer);
	const item = (request: Request) => writes.requests(request, { id, deck: 'book' });
	const reply = await call(item, { ...first, 'if-match': rows.row(id).etag }, 'PUT', { status: 'done', reply: '고쳤습니다.' });
	expect(reply.status).toBe(200);
	expect((await inbox(second)).row(id).requester).toEqual(rows.row(id).requester);
	await put(root, rows.row(id).file, { ...rows.row(id).request, target: { segment: 'b' } });
	await git('add', '-A');
	await git('commit', '-qm', '같은 번호로 다른 대상 등록');
	expect((await inbox(first)).row(id).requester).toBeNull();
}, 120_000);

it('표식이 비었거나 손상된 커밋과 허브 밖의 등록에는 같은 이름의 옛 요청자를 붙이지 않는다', async () => {
	const { root, inbox } = await open();
	const { ids: [original] } = await register(root, 'Reader');
	const invalid = [];
	for (const options of [
		{ body: '\n\nHub-Inbox: request unknown' }, { body: '\n\nHub-Inbox:' },
		{ body: '\n\nhub-inbox request local' }, { body: '\n\nHub-Inbox: request bad\n\n다른 문단' },
		{ email: 'outside@example.invalid' }, { committer: 'Other' }
	]) invalid.push((await register(root, 'Reader', options)).ids[0]);
	const rows = await inbox(first);
	expect(rows.row(original).requester).toMatchObject({ source: 'git', name: rows.viewer.name });
	expect(rows.row(original).requester.id).not.toBe(rows.viewer.id);
	for (const id of invalid) expect(rows.row(id).requester).toBeNull();
}, 120_000);

it('같은 요청을 다시 등록해도 최초 등록이 익명이거나 두 이름이 다르면 나중 이름을 채택하지 않는다', async () => {
	const { root, inbox, git } = await open();
	const [unknown, shared, other] = [randomUUID(), randomUUID(), randomUUID()];
	await register(root, 'Reader', { ids: [unknown], body: '\n\nHub-Inbox: request unknown' });
	await register(root, HUB_NAME, { ids: [shared] });
	await register(root, 'Other', { ids: [other] });
	const ids = [unknown, shared, other];
	await git('rm', '-q', ...ids.map((id) => 'decks/book/requests/' + id + '.json'));
	await git('commit', '-qm', '세 요청 삭제');
	await register(root, 'Reader', { ids });
	const rows = await inbox(first);
	for (const id of ids) expect.soft(rows.row(id).requester).toBeNull();
}, 120_000);

it('수동 작업 사본은 공용 폴더의 안전한 지정만 쓰며 잘못된 파일은 계정 키를 만들지 않고 건너뛴다', async () => {
	const { root, dir, writes, git } = await open();
	const { commit, ids: [id] } = await register(root, HUB_NAME);
	const file = join(root, '.git/hub-legacy-requesters.json');
	const backup = join(dir, 'backup');
	await git('worktree', 'add', '-q', '-b', 'manual', join(dir, 'manual'));
	/** 수동 사본에서 키가 없어도 지정된 공용 저자를 읽는다. */
	async function requester() {
		const response = await call((request) => writes.requests(request, { name: 'manual' }), first);
		const body = await response.json();
		expect(body).toMatchObject({ writable: false, viewer: null });
		expect(existsSync(join(root, '.git/hub-editor.key'))).toBe(false);
		return body.requests.find((row: { id: string }) => row.id === id).requester;
	}
	const valid = JSON.stringify({ [commit]: { [id]: 'Reader' } });
	await writeFile(file, valid, { mode: 0o600 });
	expect(await requester()).toMatchObject({ name: 'Reader', source: 'assigned' });
	await chmod(file, 0o644);
	expect(await requester()).toBeNull();
	await chmod(file, 0o600);
	await rename(file, backup);
	await symlink(backup, file);
	expect(await requester()).toBeNull();
	await rm(file);
	await link(backup, file);
	expect(await requester()).toBeNull();
	await rm(file);
	for (const text of ['{', valid.padEnd(65_537), valid.replace('"Reader"', '"Other", "' + id + '": "Reader"')]) {
		await writeFile(file, text, { mode: 0o600 });
		expect(await requester()).toBeNull();
	}
}, 120_000);

it('같은 표시 이름도 구별하고, 답변·다시 열기·삭제 복원에도 처음 등록한 사람과 기존 원문 계약을 유지한다', async () => {
	const { list, writes, post, inbox, old, git, root, dir, close } = await open();
	expect((await call(list, first, 'POST', { ...draft, requester: local })).status).toBe(400);
	const id = await post(first);
	const other = await post(second);
	const here = await post({});
	const unknown = await post(proxy);
	const [one, two] = await Promise.all([inbox(first), inbox(second)]);
	expect(one.viewer).toMatchObject({ id: expect.stringMatching(/^[a-f0-9]{64}$/), name: 'Reader' });
	expect(one.viewer.id).not.toBe(two.viewer.id);
	expect(one.row(other).requester).toEqual(two.viewer);
	expect(two.row(id).requester).toEqual(one.viewer);
	expect(two.row(here).requester).toEqual(local);
	expect(two.row(old).requester).toBeNull();
	expect(two.row(unknown).requester).toBeNull();
	expect((await inbox({})).viewer).toBeNull();
	expect((await inbox(proxy)).viewer).toBeNull();
	const normal = await (await call(list, first, 'GET', undefined, '')).json();
	expect(normal).not.toHaveProperty('viewer');
	expect(normal.requests[0]).not.toHaveProperty('requester');
	expect(await (await call(list, first, 'HEAD')).json()).toEqual(normal);
	const item = (request: Request) => writes.requests(request, { id, deck: 'book' });
	const raw = await call(item, second);
	expect(await raw.text()).toBe(await readFile(join(root, one.row(id).file), 'utf8'));
	expect(JSON.parse(one.row(id).raw)).not.toHaveProperty('requester');
	const people = { requester: one.viewer, lastEditor: two.viewer };
	let tag = one.row(id).etag;
	for (const body of [
		{ text: '한 줄로 줄여 주세요.' }, { status: 'doing' }, { status: 'done', reply: '고쳤습니다.' },
		{ status: 'open', more: '조금 더 줄여 주세요.' }
	]) {
		const updated = await call(item, { ...('text' in body ? second : first), 'if-match': tag }, 'PUT', body);
		expect(updated.status).toBe(200);
		tag = updated.headers.get('etag');
		expect((await inbox(first)).row(id)).toMatchObject(people);
	}
	const plain = await (await call(list, first, 'GET', undefined, '')).text();
	expect(plain).not.toMatch(/lastEditor|requester|Reader/);
	const removed = await call(item, { ...second, 'if-match': tag }, 'DELETE');
	expect(removed.status).toBe(200);
	const back = await call(item, { ...second, 'if-none-match': '*' }, 'POST', { undelete: (await removed.json()).commit });
	expect(back.status).toBe(201);
	const restored = (await inbox(second)).row(id);
	expect(restored).toMatchObject(people);
	expect(restored.raw).not.toMatch(/lastEditor|requester|Reader/);
	expect(await git('log', '--committer=hub@localhost', '--format=%an %ae %B')).not.toContain('@example.invalid');

	// 다른 허브에는 Git 이력과 같은 저장소 키만 건넨다.
	const copy = join(dir, 'other');
	await gitIn(dir)('clone', '-q', '--no-local', root, copy);
	await copyFile(join(root, '.git/hub-editor.key'), join(copy, '.git/hub-editor.key'));
	const remote = await service(copy, close);
	const shared = await (await call((request) => remote.requests(request, {}), second)).json();
	expect(shared.viewer).toEqual(two.viewer);
	expect(shared.requests).toEqual(expect.arrayContaining([
		expect.objectContaining({ id, ...people, raw: restored.raw, etag: restored.etag }),
		expect.objectContaining({ id: here, requester: local }), expect.objectContaining({ id: old, requester: null })
	]));
}, 120_000);

it('마지막 글을 직접 고친 계정만 보이고 같은 계정이나 확인하지 못한 편집이면 앞 이름을 지운다', async () => {
	const { post, writes, inbox, root, git } = await open();
	const id = await post(first);
	const item = (request: Request) => writes.requests(request, { id, deck: 'book' });
	const { viewer: requester } = await inbox(first);
	const { viewer: editor } = await inbox(second);
	async function edit(who: Record<string, string>, text: string) {
		const tag = (await call(item, {})).headers.get('etag') ?? '';
		expect((await call(item, { ...who, 'if-match': tag }, 'PUT', { text })).status).toBe(200);
		const row = (await inbox(first)).row(id);
		expect(row.requester).toEqual(requester);
		return row;
	}
	expect((await edit(second, '다른 사람')).lastEditor).toEqual(editor);
	expect((await edit(first, '다른 사람')).lastEditor).toEqual(editor);
	expect((await edit(first, '처음 쓴 사람')).lastEditor).toBeUndefined();
	expect((await edit({}, '이 기기')).lastEditor).toEqual(local);
	expect((await edit(proxy, '이름만 있는 접속')).lastEditor).toBeUndefined();
	const row = await edit(second, '다시 고침');
	await put(root, row.file, { ...row.request, text: '허브 밖에서 고침' });
	await git('add', '-A');
	await git('commit', '-qm', '요청 글 수정 ' + id);
	expect((await inbox(first)).row(id).lastEditor).toBeUndefined();
}, 120_000);

it('계정 없이 등록한 옛 요청은 같은 이름의 사람이 고쳐도 마지막 수정을 따로 적지 않는다', async () => {
	const { root, writes, inbox } = await open();
	const { ids: [mine] } = await register(root, 'Reader');
	const { ids: [theirs] } = await register(root, 'Writer');
	const { viewer } = await inbox(first);
	for (const id of [mine, theirs]) {
		const item = (request: Request) => writes.requests(request, { id, deck: 'book' });
		const tag = (await call(item, {})).headers.get('etag') ?? '';
		expect((await call(item, { ...first, 'if-match': tag }, 'PUT', { text: '한 줄로 줄여 주세요.' })).status).toBe(200);
	}
	const rows = await inbox(first);
	expect(rows.row(mine).requester).toMatchObject({ source: 'git', name: viewer.name });
	expect(rows.row(mine).lastEditor).toBeUndefined();
	expect(rows.row(theirs).lastEditor).toEqual(viewer);
}, 120_000);

it('두 허브에서 따로 고친 글을 합치면 수정자를 비우고, 그 뒤에 고친 사람부터 다시 적는다', async () => {
	const { root, dir, close, post, writes, inbox, git } = await open();
	const id = await post(first);
	const copy = join(dir, 'other');
	await gitIn(dir)('clone', '-q', '--no-local', root, copy);
	await copyFile(join(root, '.git/hub-editor.key'), join(copy, '.git/hub-editor.key'));
	const remote = await service(copy, close);
	const edit = async (hub: typeof writes, who: Record<string, string>, text: string) => {
		const item = (request: Request) => hub.requests(request, { id, deck: 'book' });
		const tag = (await call(item, {})).headers.get('etag') ?? '';
		expect((await call(item, { ...who, 'if-match': tag }, 'PUT', { text })).status).toBe(200);
	};
	const { viewer } = await inbox(second);
	await edit(writes, second, '두 줄로 줄여 주세요.');
	expect((await inbox(first)).row(id).lastEditor).toEqual(viewer);
	await edit(remote, second, '한 줄로 줄여 주세요.');
	await git('fetch', '-q', copy);
	await git('merge', '-q', '-X', 'theirs', '-m', '다른 허브와 합침', 'FETCH_HEAD');
	const merged = (await inbox(first)).row(id);
	expect(merged.request.text).toBe('한 줄로 줄여 주세요.');
	expect(merged.lastEditor).toBeUndefined();
	await edit(writes, second, '제목만 남겨 주세요.');
	expect((await inbox(first)).row(id).lastEditor).toEqual(viewer);
}, 120_000);

it('참고·애셋·테마와 덱의 요청은 같은 등록 경로에서 최초 계정을 남긴다', async () => {
	const { root, close } = await libraryFixture();
	const writes = await service(root, close);
	const list = (request: Request) => writes.requests(request, {});
	const targets = [{ item: site.id }, { item: 'asset-paper' }, { theme: 'ink' }, { segment: 'first' }];
	for (const target of targets) {
		const created = await call(list, first, 'POST', { target, deck: 'segment' in target ? 'book' : null, text: draft.text });
		expect(created.status).toBe(201);
	}
	const { viewer, requests } = await (await call(list, first)).json();
	expect(viewer).toMatchObject({ name: 'Reader' });
	expect(requests).toHaveLength(targets.length);
	for (const row of requests) expect(row.requester).toEqual(viewer);
}, 120_000);

it('다른 계정이 글에서 번호를 빼도 최초 요청자와 남은 표시의 그림 판을 유지한다', async () => {
	const { list, writes, inbox, git, root } = await open();
	const marks = [1, 2].map((n) => ({ n, region: { x: n * 10, y: 10, w: 20, h: 30 } }));
	const target = { segment: 'a', marks };
	const made = await call(list, first, 'POST', { ...draft, text: '①을 ②처럼', target });
	expect(made.status).toBe(201);
	const { id } = await made.json();
	const before = await inbox(first);
	expect(before.row(id).requester).toEqual(before.viewer);
	expect(before.row(id).place.samePicture).toBe(true);
	const item = (request: Request) => writes.requests(request, { id, deck: 'book' });
	const saved = await call(item, { ...second, 'if-match': before.row(id).etag }, 'PUT', { text: '②만 키워 주세요.' });
	expect(saved.status).toBe(200);
	const after = (await inbox(second)).row(id);
	expect(after.request.target).toEqual({ segment: 'a', marks: [marks[1]] });
	expect.soft(after.requester).toEqual(before.viewer);
	expect.soft(after.place.samePicture).toBe(true);
	expect(after.lastEditor).toEqual((await inbox(second)).viewer);
	expect(await git('log', '-1', '--format=%B')).toContain('Hub-Inbox: edit ' + after.lastEditor.id);
	// 남은 번호의 좌표까지 고친 파일에는 처음 기록을 붙이지 않는다.
	await put(root, after.file, { ...after.request, target: { segment: 'a', marks: [{ ...marks[0], n: 2 }] } });
	await git('add', '-A');
	await git('commit', '-qm', '남은 영역을 옮김');
	const moved = (await inbox(first)).row(id);
	expect(moved.requester).toBeNull();
	expect(moved.lastEditor).toBeUndefined();
	expect(moved.place.samePicture).not.toBe(true);
}, 120_000);

it.each([
	{ kind: '컴포넌트 견본에 가리켜 적은', target: { scene: 'title' }, text: '① 제목', edited: '제목을 줄여 주세요.' },
	{ kind: '새 참고 추가', target: { library: true }, text: '새 참고를 추가해 주세요.', edited: '새 참고를 추가해 주세요.\nhttps://example.com/other' }
])('$kind 요청은 다른 계정이 글을 고쳐도 최초 요청자를 유지한다', async ({ target, text, edited }) => {
	const { list, writes, inbox } = await open();
	const focus = { canvas: { w: 1280, h: 720 }, marks: [{ n: 1, region: { x: 20, y: 30, w: 60, h: 40 } }] };
	const made = await call(list, first, 'POST', { deck: null, text, target: 'scene' in target ? { ...target, focus } : target });
	expect(made.status).toBe(201);
	const { id } = await made.json();
	const before = await inbox(first);
	expect(before.row(id).requester).toEqual(before.viewer);
	const item = (request: Request) => writes.requests(request, { id, deck: null });
	const saved = await call(item, { ...second, 'if-match': before.row(id).etag }, 'PUT', { text: edited });
	expect(saved.status).toBe(200);
	const after = (await inbox(second)).row(id);
	expect(after.requester).toEqual(before.viewer);
	expect(after.lastEditor).toEqual((await inbox(second)).viewer);
	expect(after.request.target).toEqual(target);
	expect(after.request.text).toBe(edited);
}, 120_000);

it('덱 설정은 덱만, 직접 바꾼 구간은 해당 덱의 같은 id만 높인다. 같은 이름의 다른 사람에게는 섞이지 않는다', async () => {
	const { post, save, inbox, git } = await open();
	const a = await post(second);
	const b = await post(second, { ...draft, target: { segment: 'b' } });
	const elsewhere = await post(second, { ...draft, deck: 'article' });
	await save(first, { ...deck(segment('a'), segment('b')), title: '새 덱 제목' });
	expect((await inbox(first)).row(a).recentEdit).toBe('deck');
	await save(first, deck(segment('a', '고침'), segment('b')));
	await save(second, deck(segment('a', '고침'), segment('b', '둘')));
	const [one, two, here] = await Promise.all([inbox(first), inbox(second), inbox({})]);
	expect(one.row(a).recentEdit).toBe('slide');
	expect(one.row(b).recentEdit).toBe('deck');
	expect(one.row(elsewhere)).not.toHaveProperty('recentEdit');
	expect(two.row(a).recentEdit).toBe('deck');
	expect(two.row(b).recentEdit).toBe('slide');
	expect(here.row(a)).not.toHaveProperty('recentEdit');
	expect(await git('log', '-3', '--format=%an %ae %B')).not.toContain('@example.invalid');
}, 120_000);

it('파일 편집 실험의 돌려보내기는 묶어서 등록하고, 대신 저장한 덱과 라이브에는 편집 기록을 붙이지 않는다', async () => {
	const { writes, work, trial, git, build, tip, edit } = await openChanges();
	await edit({ [path]: format(deck(segment('a', '실험'), segment('b'))) });
	build.built = { now: 'a'.repeat(16), next: 'b'.repeat(16) };
	const region = { x: 20, y: 40, w: 80, h: 60 };
	const reference = { segment: 'a', revision: await tip(git), canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }] };
	const notes = [
		{ deck: 'book', segment: 'a', beat: null, text: '①을 ②처럼', revision: await tip(), generation: build.built.next,
			marks: [{ n: 1, region }], reference: { ...reference, generation: build.built.now } },
		{ deck: 'book', segment: 'b', beat: null, text: '확인하세요.' }
	];
	await writeFile(join(work, path), format(deck(segment('a', '실험'), segment('b', '바깥 편집'))));
	const sent = await call((request) => writes.returnChanges(request, { name }), first, 'POST', { notes });
	expect(sent.status).toBe(201);
	const read = (workspace?: string) => call((request) => writes.requests(request, { name: workspace }), first);
	const body = await (await read(name)).json();
	expect(body.viewer).toMatchObject({ name: 'Reader' });
	expect(body.requests).toHaveLength(2);
	expect(body.requests).toContainEqual(expect.objectContaining({
		request: expect.objectContaining({ target: { segment: 'a', marks: notes[0].marks, reference } })
	}));
	for (const row of body.requests) {
		expect(row.requester).toEqual(body.viewer);
		expect(row).not.toHaveProperty('recentEdit');
	}
	expect((await (await read()).json()).requests).toHaveLength(0);
	expect(await trial('log', '-1', '--format=%B', '--', path)).not.toContain(body.viewer.id);
}, 120_000);

it('허브가 맡은 실험의 돌려보내기도 한 커밋의 모든 요청에 최초 계정을 남긴다', async () => {
	const { writes, changes, post, trial } = await openChanges();
	expect((await post('take', (await changes()).tag)).status).toBe(200);
	const notes = ['a', 'b'].map((segment) => ({ deck: 'book', segment, beat: null, text: draft.text }));
	const sent = await call((request) => writes.returnChanges(request, { name }), first, 'POST', { notes });
	expect(sent.status).toBe(201);
	const list = (request: Request) => writes.requests(request, { name });
	const { viewer, requests } = await (await call(list, first)).json();
	expect(viewer).toMatchObject({ name: 'Reader' });
	expect(requests).toHaveLength(2);
	for (const row of requests) expect(row.requester).toEqual(viewer);
	expect(await trial('log', '-1', '--format=%B')).toContain('요청 2개 등록\n\nHub-Inbox: request ' + viewer.id);
}, 120_000);

it('다른 덱에 복사한 같은 번호나 같은 자리에 새로 쓴 요청에는 작성자를 물려주지 않는다', async () => {
	const { root, git, post, inbox } = await open();
	const id = await post(first);
	const original = (await inbox(first)).row(id);
	await put(root, 'decks/article/requests/' + id + '.json', original.raw);
	await git('add', '-A');
	await git('commit', '-qm', '다른 덱으로 요청 복사');
	const copied = await inbox(second);
	expect(copied.row(id, 'article').requester).toBeNull();
	expect(copied.row(id, 'book').requester).toEqual(original.requester);
	await put(root, original.file, { ...original.request, at: '2025-01-01T00:00:00Z' });
	await git('add', '-A');
	await git('commit', '-qm', '같은 이름의 다른 요청');
	expect((await inbox(first)).row(id, 'book').requester).toBeNull();
}, 120_000);

it('덱 삭제를 되돌리고 이름을 두 번 바꿔도 처음 등록한 사람과 저장한 구간을 잇는다', async () => {
	const { writes, post, save, inbox } = await open();
	const a = await post(second);
	const b = await post(second, { ...draft, target: { segment: 'b' } });
	const requester = (await inbox(second)).viewer;
	await save(first, deck(segment('a', '고침'), segment('b')));
	const handle = (request: Request) => writes.decks(request, { id: 'book' });
	const tag = (await call(handle, {})).headers.get('etag') ?? '';
	const removed = await call(handle, { ...second, 'if-match': tag }, 'DELETE');
	expect(removed.status).toBe(200);
	const restored = await call(handle, { ...second, 'if-none-match': '*' }, 'POST', { undelete: (await removed.json()).commit });
	expect(restored.status).toBe(201);
	const back = await inbox(first);
	expect.soft(back.row(a)).toMatchObject({ requester, recentEdit: 'slide' });
	expect.soft(back.row(b)).toMatchObject({ requester, recentEdit: 'deck' });
	let current = restored;
	for (const [id, to] of [['book', 'talk'], ['talk', 'paper']]) {
		const rename = (request: Request) => writes.decks(request, { id, rename: true });
		current = await call(rename, { ...second, 'if-match': current.headers.get('etag') ?? '' }, 'POST', { to });
		expect(current.status).toBe(204);
	}
	const moved = await inbox(first);
	expect.soft(moved.row(a, 'paper')).toMatchObject({ requester, recentEdit: 'slide' });
	expect.soft(moved.row(b, 'paper')).toMatchObject({ requester, recentEdit: 'deck' });
}, 120_000);

it('작업 사본에서 옮긴 덱과 옛 이름으로 만든 덱에 같은 요청이 있어도 원래 덱에만 기록을 잇는다', async () => {
	const { root, git, post, save, inbox } = await open();
	const id = await post(second);
	await save(first, deck(segment('a', '고침'), segment('b')));
	const original = (await inbox(first)).row(id);
	await git('mv', 'decks/book', 'decks/talk');
	await put(root, 'decks/talk/deck.json', { ...JSON.parse(await git('show', 'HEAD:' + path)), id: 'talk', title: '발표' });
	await git('commit', '-qam', '작업 사본 저장');
	await put(root, path, deck(segment('a'), segment('b')));
	await put(root, original.file, original.raw);
	await git('add', '-A');
	await git('commit', '-qm', '비어 있는 이름에 새 덱 만들기');
	const now = await inbox(first);
	expect.soft(now.row(id, 'talk')).toMatchObject({ requester: original.requester, recentEdit: 'slide' });
	expect.soft(now.row(id, 'book').requester).toBeNull();
	expect(now.row(id, 'book')).not.toHaveProperty('recentEdit');
}, 120_000);

it('다른 갈래에서 옛 이름으로 저장한 판은 잇고 같은 이름으로 서로 다른 덱을 옮긴 이력은 섞지 않는다', async () => {
	const { root, git, post, save, inbox } = await open();
	const id = await post(second);
	const requester = (await inbox(second)).viewer;
	await git('branch', 'move');
	await git('branch', 'other');
	await save(first, deck(segment('a', '고침'), segment('b')));
	async function move(branch: string, from: string) {
		await git('switch', '-q', branch);
		const previous = JSON.parse(await git('show', 'HEAD:decks/' + from + '/deck.json'));
		await git('mv', 'decks/' + from, 'decks/talk');
		await put(root, 'decks/talk/deck.json', { ...previous, id: 'talk' });
		await git('commit', '-qam', '폴더 옮기기');
		await git('switch', '-q', 'main');
	}
	await move('move', 'book');
	await git('merge', '-q', '--no-edit', 'move');
	expect((await inbox(first)).row(id, 'talk')).toMatchObject({ requester, recentEdit: 'slide' });
	// 합친 결과에 두 이름 중 무엇을 남겼는지, 부모별 이동만으로는 확인할 수 없다.
	await move('other', 'article');
	await git('merge', '-q', '--no-edit', '-s', 'ours', 'other');
	const uncertain = (await inbox(first)).row(id, 'talk');
	expect(uncertain.requester).toBeNull();
	expect(uncertain).not.toHaveProperty('recentEdit');
}, 120_000);

it('최근 저장 32건을 덱마다 번갈아 뽑아 한 덱의 연속 저장이 다른 덱을 밀어내지 않는다', async () => {
	const { root, post, save, inbox, head } = await open();
	const a = await post(second);
	const b = await post(second, { ...draft, target: { segment: 'b' } });
	const other = await post(second, { ...draft, deck: 'article' });
	await save(first, { ...deck(segment('a', '글')), id: 'article' }, 'article');
	await save(first, deck(segment('a', '책'), segment('b')));
	// 첫 저장과 같은 작성자와 메시지로 b만 더 저장한다. 가장 오래된 a의 편집은 32건 밖이다.
	const saved = await head();
	const commit = gitIn(root, { GIT_COMMITTER_NAME: HUB_NAME, GIT_COMMITTER_EMAIL: HUB_EMAIL });
	for (let i = 1; i <= 31; i++) {
		await put(root, path, deck(segment('a', '책'), segment('b', '수정 ' + i)));
		await commit('commit', '-qa', '-C', saved);
	}
	const now = await inbox(first);
	expect.soft(now.row(other).recentEdit).toBe('slide');
	expect.soft(now.row(a).recentEdit).toBe('deck');
	expect(now.row(b).recentEdit).toBe('slide');
}, 120_000);

it('다른 기기가 조금 앞선 저장은 세고 먼 미래와 30일을 넘긴 저장은 세지 않는다', async () => {
	const { root, post, save, inbox } = await open();
	const id = await post(second);
	await save(first, deck(segment('a', '고침'), segment('b')));
	for (const [minutes, expected] of [[2, 'slide'], [60, undefined], [-31 * 24 * 60, undefined]] as const) {
		const commit = gitIn(root, {
			GIT_COMMITTER_NAME: HUB_NAME, GIT_COMMITTER_EMAIL: HUB_EMAIL,
			GIT_COMMITTER_DATE: new Date(Date.now() + minutes * 60_000).toISOString()
		});
		await commit('commit', '--amend', '-q', '--no-edit');
		expect.soft((await inbox(first)).row(id).recentEdit).toBe(expected);
	}
}, 120_000);

it('이전 커밋 객체가 없어도 현재 판의 목록과 원문은 읽을 수 있다', async () => {
	const { root, dir, head, post, inbox } = await open();
	const parent = await head();
	const id = await post(first);
	const before = (await inbox(first)).row(id);
	expect(before.requester).toMatchObject({ name: 'Reader' });
	// 작업 트리와 HEAD는 그대로 두고 이 격리 저장소의 조상 커밋 하나만 읽지 못하게 한다.
	const object = join(root, '.git/objects', parent.slice(0, 2), parent.slice(2));
	const kept = join(dir, 'parent');
	await rename(object, kept);
	try {
		expect((await inbox(first)).row(id)).toEqual({ ...before, requester: null });
	} finally {
		await rename(kept, object);
	}
}, 120_000);

it('빌드한 허브를 다시 열어도 계정이 이어지고 키를 읽지 못하면 원래 권한으로만 읽고 쓴다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const api = '/api/requests';
	const create = (url: string) => fetch(url + api, {
		method: 'POST', headers: { origin: url, 'content-type': 'application/json', ...first }, body: JSON.stringify(draft)
	});
	const read = async (url: string, headers: Record<string, string>) => (await fetch(url + api + '?inbox=1', { headers })).json();
	expect((await create(hub.url)).status).toBe(201);
	const { viewer, requests } = await read(hub.url, first);
	expect(viewer).toMatchObject({ name: 'Reader' });
	expect(requests[0].requester).toEqual(viewer);
	expect((await read(hub.url, second)).viewer.id).not.toBe(viewer.id);
	expect(hub.output()).not.toContain('@example.invalid');
	await hub.close();
	const next = await repo.start();
	expect((await read(next.url, first)).viewer).toEqual(viewer);
	await chmod(join(repo.root, '.git/hub-editor.key'), 0o644);
	expect((await create(next.url)).status).toBe(201);
	const after = await read(next.url, first);
	expect(after.viewer).toBeNull();
	expect(after.requests).toHaveLength(2);
	expect(after.requests.map((row: { requester: unknown }) => row.requester)).toEqual(expect.arrayContaining([viewer, null]));
	expect((await repo.git('status', '--porcelain')).trim()).toBe('');
}, 120_000);
