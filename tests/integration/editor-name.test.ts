/** Tailscale Serve를 거친 요청이 그 사람의 이름으로 커밋되고, 이름이 없거나 이 기기의 명령인 척하는 요청은 거절되는지 빌드한 허브에서 본다. */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { syncRepos } from '../helpers/sync-repos.ts';
import { book, experiment, fixture, format, original } from './deck-save-fixture.ts';

const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const titled = (title: string) => ({ ...book, segments: [{ ...book.segments[0], props: { title } }] });
const named = (word: string) => '=?utf-8?q?' + [...Buffer.from(word)].map((byte) => '=' + byte.toString(16).padStart(2, '0')).join('') + '?=';
/** Serve가 테일넷의 사람과 태그를 단 기기에 저마다 붙이는 헤더다. */
const device = { 'x-forwarded-for': '100.64.0.7', 'x-forwarded-host': 'hub.example.ts.net', 'x-forwarded-proto': 'https' };
const person = (name: string) => ({ ...device, 'tailscale-user-login': 'garam@example.com', 'tailscale-user-name': named(name) });

const send = (hub: Hub, method: string, route: string, extra: Record<string, string>, body?: string) => fetch(hub.url + route, {
	method, body, headers: { origin: hub.url, 'content-type': 'application/json', ...extra }
});

it('저장한 사람의 이름을 커밋과 이력에 남기고, 이 기기에서 한 저장은 허브의 이름으로 둔다', async () => {
	const repo = await fixture();
	const paper = await experiment(repo.root);
	const hub = await repo.start();
	const save = async (api: string, before: string, after: string, extra: Record<string, string>) => {
		const response = await send(hub, 'PUT', api, { 'if-match': tagOf(before), ...extra }, after);
		expect(response.status, await response.text() + hub.output()).toBe(204);
	};
	const [one, two, three, four] = ['하나', '둘', '셋', '넷'].map((title) => format(titled(title)));
	await save('/api/decks/book', original, one, person('김가람'));
	await save('/api/decks/book', one, two, person('이나래'));
	await save('/api/decks/book', two, three, {});
	const people = async (root: string, count: number) =>
		(await gitIn(root)('log', `-${count}`, '--format=%an <%ae>, %cn <%ce>')).trim().split('\n');
	const hubMade = 'Presentation Hub <hub@localhost>';
	expect(await people(repo.root, 3)).toEqual([
		`${hubMade}, ${hubMade}`, `이나래 <hub@localhost>, ${hubMade}`, `김가람 <hub@localhost>, ${hubMade}`
	]);
	const { versions } = await (await fetch(hub.url + '/api/decks/book/history')).json();
	expect(versions.map(({ by, count }: { by: string | null; count: number }) => [by, count]).slice(0, 3)).toEqual([
		[null, 1], ['이나래', 1], ['김가람', 1]
	]);

	const head = await repo.head();
	const refused = await send(hub, 'PUT', '/api/decks/book', { 'if-match': tagOf(three), ...device }, four);
	expect(refused.status).toBe(403);
	expect((await refused.json()).message).toContain('이름을 알 수 없어 저장하지 않았습니다');
	expect(await repo.head()).toBe(head);
	expect((await fetch(hub.url + '/api/decks/book', { headers: device })).status).toBe(200);

	await save('/api/w/paper/decks/article', format({ ...book, id: 'article' }), format({ ...titled('실험'), id: 'article' }), person('이나래'));
	expect(await people(paper.root, 1)).toEqual([`이나래 <hub@localhost>, ${hubMade}`]);

	// 갈라진 실험을 합쳐 반영하면 두 부모를 가진 커밋에도 반영한 사람이 남는다.
	const draft = join(repo.dir, 'draft');
	await repo.git('worktree', 'add', '-q', '-b', 'draft', draft, repo.initial);
	await writeFile(join(draft, 'note.txt'), '실험\n');
	await gitIn(draft)('add', '-A');
	await gitIn(draft)('commit', '-qm', '실험');
	const landed = await send(hub, 'POST', '/api/hub/land', { ...person('김가람'), 'x-hub-command-version': HUB_COMMAND_VERSION }, '{"branch":"draft"}');
	const report = await landed.json();
	expect(report, JSON.stringify(report)).toMatchObject({ state: 'landed' });
	expect((await gitIn(repo.root)('log', '-1', '--merges', '--format=%an')).trim()).toBe('김가람');
}, 240_000);

it('다른 사람이 실험 폴더에서 고친 파일을 반영하는 사람의 이름으로 남기지 않는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const command = async (route: string, extra: Record<string, string>, body: object) =>
		(await send(hub, 'POST', '/api/hub/' + route, { 'x-hub-command-version': HUB_COMMAND_VERSION, ...extra }, JSON.stringify(body))).json();
	const made = await command('experiment', {}, { action: 'try', name: 'own' });
	expect(made, hub.output()).toMatchObject({ state: 'ready', branch: 'own' });
	await writeFile(join(made.root, 'note.txt'), '이 기기에서 고친 글\n');
	expect(await command('land', person('김가람'), { branch: 'own' }), hub.output()).toMatchObject({ state: 'landed' });
	expect((await repo.git('log', '-1', '--format=%an', '--', 'note.txt')).trim()).toBe('Presentation Hub');
}, 120_000);

it('다른 기기에서 실험에 남긴 요청은 그 사람의 이름으로, 먼저 저장한 실험의 파일은 허브의 이름으로 남긴다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const made = await (await send(hub, 'POST', '/api/hub/experiment', { 'x-hub-command-version': HUB_COMMAND_VERSION }, '{"action":"try","name":"own"}')).json();
	expect(made, hub.output()).toMatchObject({ state: 'ready', branch: 'own' });
	await writeFile(join(made.root, 'note.txt'), '이 기기에서 고치던 글\n');
	const body = JSON.stringify({ deck: 'book', target: { segment: book.segments[0].id }, text: '제목을 줄여 주세요.' });
	expect((await send(hub, 'POST', '/api/w/own/requests', device, body)).status).toBe(403);
	const left = await send(hub, 'POST', '/api/w/own/requests', person('김가람'), body);
	expect(left.status, await left.text() + hub.output()).toBe(201);
	const last = async (path: string) => (await gitIn(made.root)('log', '-1', '--format=%an', '--', path)).trim();
	expect([await last('decks/book/requests'), await last('note.txt')]).toEqual(['김가람', 'Presentation Hub']);
}, 120_000);

it('저장하지 않은 덱을 발표하는 데는 이름이 필요 없고, 콘텐츠도 바뀌지 않는다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const head = await repo.head();
	const body = format(titled('저장 전'));
	const kept = await send(hub, 'POST', '/api/decks/book/present', { ...device, 'if-match': tagOf(original) }, body);
	expect(kept.status, await kept.clone().text() + hub.output()).toBe(201);
	const shown = await fetch(hub.url + '/decks/book/present?copy=' + (await kept.json()).copy, { headers: device });
	expect(shown.status, hub.output()).toBe(200);
	expect(await shown.text()).toContain('저장 전');
	expect((await send(hub, 'PUT', '/api/decks/book', { ...device, 'if-match': tagOf(original) }, body)).status).toBe(403);
	expect(await repo.head()).toBe(head);
}, 120_000);

it('Host와 Origin을 이 기기의 주소로 꾸민 요청으로는 이 기기의 명령을 쓸 수 없다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const command = (route: string, extra: Record<string, string>, body: object) =>
		send(hub, 'POST', '/api/hub/' + route, { 'x-hub-command-version': HUB_COMMAND_VERSION, ...extra }, JSON.stringify(body));
	for (const route of ['experiment', 'transfer', 'collect', 'drop', 'request']) {
		const response = await command(route, person('김가람'), { action: 'try', name: 'forged' });
		expect(response.status, route).toBe(403);
		expect(await response.json(), route).toMatchObject({ state: 'rejected', code: 'origin' });
	}
	expect(await gitIn(repo.root)('branch', '--list', 'forged')).toBe('');
	const own = await command('experiment', {}, { action: 'try', name: 'own' });
	expect(await own.json(), hub.output()).toMatchObject({ state: 'ready', branch: 'own' });
}, 120_000);

it('사람이 누른 동기화도 두 기기의 이력을 합친 커밋은 허브가 만든다', async () => {
	const { first, store, a, b, second, close } = await syncRepos();
	const hub = await startHub({ content: first, env: {
		HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store, HUB_AUTOSAVE_MS: '120000',
		HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000', pnpm_config_offline: 'true'
	} });
	close.push(hub.close);
	await writeFile(join(second, 'other.txt'), '다른 기기\n');
	await b('add', '-A');
	await b('commit', '-qm', '다른 기기');
	await b('push', '-q', 'origin', 'main');
	await writeFile(join(first, 'mine.txt'), '이 기기\n');
	await a('add', '-A');
	await a('commit', '-qm', '이 기기');
	const response = await fetch(hub.url + '/api/hub/sync', { method: 'POST', headers: { origin: hub.url, 'content-type': 'application/octet-stream', ...person('김가람') } });
	expect(response.ok, await response.text() + hub.output()).toBe(true);
	await vi.waitFor(async () => {
		expect((await a('log', '-1', '--merges', '--format=%an')).trim(), hub.output()).toBe('Presentation Hub');
	}, { timeout: 60_000, interval: 250 });
}, 120_000);
