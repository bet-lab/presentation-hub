/** 실제 빌드한 허브를 예제 복사본의 별도 Git에만 연결한다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { cleanAll } from '../helpers/clean-all.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const review = '/api/hub/write-review';
const resource = '/api/hub/test-write-resources/one';

/** 새 문서에서 HTTP 캐시를 쓰지 않고 바이트와 태그를 함께 읽는다. */
async function read(page: Page, path: string) {
	return page.evaluate(async (path) => {
		const response = await fetch(path, { cache: 'no-store' });
		return { status: response.status, body: await response.text(), tag: response.headers.get('etag') };
	}, path);
}

/** Origin은 브라우저가 채운다. 호출자는 확인한 태그와 고정한 자원·동작만 정한다. */
async function change(page: Page, path: string, method: string, tag: string | null, body: string) {
	if (!tag) throw new Error('확인할 태그가 없습니다.');
	return page.evaluate(async ({ path, method, tag, body }) => {
		const response = await fetch(path, {
			method, body, headers: { 'content-type': 'application/json', 'if-match': tag }
		});
		return { status: response.status, body: await response.text() };
	}, { path, method, tag, body });
}

test('다른 Git 안에 든 예제 목록은 그대로 읽고 시험 허가가 없으면 시험 경로를 열지 않는다', async ({ request }) => {
	const example = await copyExampleContent();
	let server: Hub | undefined;
	try {
		await gitIn(dirname(example.root))('init', '-q', '-b', 'main');
		server = await startHub({ content: example.root, env: { HUB_TEST_WRITE_RESOURCES: '' } });
		const snapshot = await request.get(server.url + review);
		expect(snapshot.status()).toBe(200);
		expect(await snapshot.json()).toMatchObject({ state: 'disabled', changes: [] });
		expect((await request.get(server.url + resource)).status()).toBe(404);
		const list = await request.get(server.url + '/decks.json');
		expect(await list.json()).toMatchObject({ decks: expect.arrayContaining([expect.objectContaining({ id: 'demo' })]) });
	} finally {
		await cleanAll([async () => { await server?.close(); }, example.cleanup]);
	}
});

test('저장 결과를 새 탭에서 읽고 외부 변경을 다시 확인한다. 실패한 후보의 원본과 커밋은 유지된다', async ({ page }, info) => {
	info.setTimeout(180_000);
	const repo = await contentRepo();
	let server: Hub | undefined;
	try {
		const first = '{ "title": "저장 전" }\n';
		const next = '{ "title": "저장한 값" }\n';
		const file = join(repo.root, 'write-tests/one.json');
		await mkdir(join(repo.root, 'write-tests'));
		await writeFile(file, first);
		await repo.git('config', 'user.name', 'hub-test');
		await repo.git('config', 'user.email', 'hub-test@example.invalid');
		await repo.git('add', 'write-tests');
		await repo.git('commit', '-qm', '저장 전');
		const before = await repo.git('rev-parse', 'HEAD');
		const draft = await repo.addWorktree('draft', 'draft');
		// 기기에 이미 있는 core.hooksPath나 사용자별 훅을 상속하지 않는다.
		const home = dirname(repo.root);
		server = await startHub({ content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home, HUB_TEST_WRITE_RESOURCES: '1' } });
		const url = server.url;
		await page.goto(url + '/decks');
		expect((await read(page, '/w/draft' + resource)).status).toBe(404);
		expect((await read(page, '/w/draft' + review)).status).toBe(404);
		expect((await read(page, '/api/hub/test-write-resources/..%2Fpackage')).status).toBe(404);
		const current = await read(page, resource);
		expect(current.body).toBe(first);
		const saved = await change(page, resource, 'PUT', current.tag, next);
		expect(saved.status, saved.body + server.output()).toBe(204);
		expect(await repo.git('rev-parse', 'HEAD^')).toBe(before);
		const tab = await page.context().newPage();
		await tab.goto(url + '/decks');
		const stored = await read(tab, resource);
		expect(stored.body).toBe(next);
		expect(stored.tag).not.toBe(current.tag);
		expect((await change(page, resource, 'PUT', current.tag, first)).status).toBe(412);
		expect(await readFile(join(draft, 'write-tests/one.json'), 'utf8')).toBe(first);

		const head = await repo.git('rev-parse', 'HEAD');
		const deck = join(repo.root, 'decks/demo/deck.json');
		const original = JSON.parse(await readFile(deck, 'utf8'));
		const broken = JSON.stringify({ ...original, title: '' });
		await writeFile(deck, broken);
		const invalid = await read(tab, review);
		expect(JSON.parse(invalid.body)).toMatchObject({ state: 'changed', changes: [{ path: 'decks/demo/deck.json' }] });
		const accept = (tag: string | null) => change(tab, review, 'POST', tag, '{"action":"accept"}');
		expect((await accept(invalid.tag)).status).toBe(422);
		expect(await readFile(deck, 'utf8')).toBe(broken);
		expect(await repo.git('rev-parse', 'HEAD')).toBe(head);
		const fixed = JSON.stringify({ ...original, title: '검사한 제목' });
		await writeFile(deck, fixed);
		expect((await accept(invalid.tag)).status).toBe(412);
		const checked = await read(tab, review);
		const accepted = await accept(checked.tag);
		expect(accepted.status, accepted.body + server.output()).toBe(204);
		expect(await repo.git('rev-parse', 'HEAD^')).toBe(head);
		expect(await repo.git('show', 'HEAD:decks/demo/deck.json')).toBe(fixed);
		expect(JSON.parse((await read(page, review)).body)).toMatchObject({ state: 'clean', changes: [] });
	} finally {
		await cleanAll([async () => { await server?.close(); }, repo.cleanup]);
	}
});

test('중단 기록을 해석하지 못하면 라이브 게시만 멈추고 정상 작업 공간은 계속 연다', async ({ page, request }) => {
	const repo = await contentRepo();
	let server: Hub | undefined;
	try {
		await repo.addWorktree('draft', 'draft');
		const record = join(repo.root, '.git/hub-write.json');
		const deck = join(repo.root, 'decks/demo/deck.json');
		const broken = '{';
		const pending = JSON.stringify({ ...JSON.parse(await readFile(deck, 'utf8')), title: '게시되면 안 되는 판' });
		await writeFile(deck, pending);
		await writeFile(record, broken);
		const home = dirname(repo.root);
		server = await startHub({ content: repo.root, env: { HOME: home, XDG_CONFIG_HOME: home } });
		const result = await request.get(server.url + review);
		expect(await result.json()).toMatchObject({ state: 'blocked', changes: [] });
		expect(result.headers().etag).toBeUndefined();
		expect((await request.get(server.url + '/decks.json')).status()).toBe(503);
		expect((await request.get(server.url + '/decks/demo/present')).status()).toBe(503);
		await page.goto(server.url + '/decks');
		await expect(page.getByTestId('write-review-status')).toContainText('저장, 새 덱, 삭제를 멈췄습니다');
		await expect(page.getByText('게시되면 안 되는 판')).toHaveCount(0);
		const asset = page.waitForResponse((response) => new URL(response.url()).pathname.startsWith('/g/'));
		await page.goto(server.url + '/w/draft/decks/demo/present');
		expect((await asset).status()).toBe(200);
		await expect(page.getByRole('heading', { name: '작은 규칙이 무늬가 되기까지' })).toBeVisible({ timeout: 15_000 });
		expect((await request.get(server.url + '/decks.json')).status()).toBe(503);
		expect(await readFile(record, 'utf8')).toBe(broken);
		expect(await readFile(deck, 'utf8')).toBe(pending);
	} finally {
		await cleanAll([async () => { await server?.close(); }, repo.cleanup]);
	}
});
