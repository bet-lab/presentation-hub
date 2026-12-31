/** 쓰지 않는 장면을 가리고 지우고 되돌리는 길을 빌드한 허브와 실제 Git으로 대조한다. 쓰는 곳은 덱의 버전, 요청, 변형, 불러 쓰는 파일까지 센다. */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { book, fixture, format, listen, path } from './deck-save-fixture.ts';
import { site } from './theme-fixture.ts';

type Unused = { writable: boolean; held: boolean; unread: string | null; scenes: { id: string; name: string; with: string[]; tag: string }[] | null };

const variant = (id: string, of: string) => sceneTs(id).replace("kind: 'slide'", `kind: 'slide', variantOf: '${of}'`);
const scene = (id: string, script = '', declared = sceneTs(id)) => ({
	[`scenes/${id}/scene.ts`]: declared, [`scenes/${id}/Scene.svelte`]: sceneSvelte(id, script)
});
const segment = (id: string, name: string, more: object = {}) => ({ id, scene: name, sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const atlas = { id: 'old', name: '지도', scene: 'atlas', sceneVersion: 1, seed: 1, props: { title: '옛' }, beats: [] };

/**
 * 덱은 graph를 쓰고, atlas는 쓰지 않는 버전에만 있다. graph는 tones의 파일을 불러 쓴다. base와 두 변형은
 * 쓰는 곳이 없다. lone은 어디에도 기대지 않는다. _shared는 장면이 아니다.
 */
async function stocked(more: Record<string, string> = {}, options: Parameters<Awaited<ReturnType<typeof fixture>>['start']> = []) {
	const repo = await fixture();
	const put = async (files: Record<string, string>) => {
		for (const [name, text] of Object.entries(files)) {
			await mkdir(dirname(join(repo.root, name)), { recursive: true });
			await writeFile(join(repo.root, name), text);
		}
	};
	await put({
		...scene('graph', "import { tone } from '../tones/tone.ts'; const kept = tone;"), ...scene('tones'), ...scene('atlas'), ...scene('lone'), ...scene('base'),
		'scenes/tones/tone.ts': "export const tone = 'teal';\n",
		...scene('base--dense', '', variant('base--dense', 'base')), ...scene('base--wide', "import { gap } from '../base/gap.ts'; const kept = gap;", variant('base--wide', 'base')),
		'scenes/base/gap.ts': 'export const gap = 24;\n',
		'scenes/_shared/colors.ts': 'export {};\n', 'scenes/lone/notes/기록.md': '# 기록\r\n',
		'.gitignore': 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n.DS_Store\n',
		[path]: format({ ...book, segments: [segment('a', 'title'), segment('b', 'graph', { takes: [atlas, { id: 'now', name: '그래프', use: true }] })] }),
		...more
	});
	await chmod(join(repo.root, 'scenes/lone/notes/기록.md'), 0o755);
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '장면');
	/** 허브를 거치지 않고 라이브에 커밋한다. */
	const outside = async (message: string) => {
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', message);
		return repo.head();
	};
	/** 서버와 같은 규칙으로 지은 폴더의 태그다. 화면의 목록에 없는 폴더도 옳은 태그로 보낼 수 있다. */
	const tagOf = async (id: string) => {
		const hash = createHash('sha256');
		for (const row of (await repo.git('ls-tree', '-rz', 'HEAD', 'scenes/' + id)).split('\0').filter(Boolean)) {
			const [, mode, oid, file] = /^(\d+) blob ([0-9a-f]+)\t([^]+)$/.exec(row) ?? [];
			hash.update(file + '\0' + mode + '\0' + oid + '\0');
		}
		return { id, tag: '"' + hash.digest('hex') + '"' };
	};
	return { ...repo, put, outside, tagOf, initial: await repo.head(), hub: await repo.start(...options) };
}

/** 감시 빌드가 지금 파일을 담을 때까지 기다린 목록이다. */
async function unused(hub: Hub) {
	let last: Unused | undefined;
	await expect.poll(async () => {
		const response = await fetch(hub.url + '/api/scenes/unused');
		expect(response.status, hub.output()).toBe(200);
		last = await response.json();
		return last?.scenes;
	}, { timeout: 60_000, interval: 300 }).not.toBeNull();
	const scenes = last?.scenes ?? [];
	return {
		rows: scenes.map(({ id, with: others }) => [id, others]),
		tags: (...ids: string[]) => ids.map((id) => ({ id, tag: scenes.find((entry) => entry.id === id)?.tag }))
	};
}
const send = (hub: Hub, body: object, headers: Record<string, string> = {}) => fetch(hub.url + '/api/scenes/removals', {
	method: 'POST', body: JSON.stringify(body), headers: { origin: hub.url, 'content-type': 'application/json', ...headers }
});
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
const NOT_REMOVED = [412, { message: '삭제하지 못했습니다. 목록을 확인해 주세요.' }];
const CHANGED = [412, { message: '삭제했지만 그 뒤에 다른 곳에서 바꿨습니다. 목록을 확인해 주세요.' }];
const LOCKED = [409, { message: '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.' }];
async function removed(hub: Hub, remove: object[], headers: Record<string, string> = {}) {
	const [status, body] = await answer(await send(hub, { remove }, headers));
	expect(status, JSON.stringify(body) + hub.output()).toBe(200);
	return String(body.commit);
}

describe('쓰지 않는 장면 삭제', { timeout: 180_000 }, () => {
	it('어디에서도 쓰지 않는 장면만 함께 지울 것과 알리고, 고른 폴더를 한 커밋으로 지운 뒤 바이트와 권한까지 되돌린다', async () => {
		const { hub, git, head, initial, root } = await stocked();
		const before = await unused(hub);
		expect(before.rows).toEqual([['base', ['base--dense', 'base--wide']], ['base--dense', []], ['base--wide', []], ['lone', []]]);
		const entries = await git('ls-tree', '-r', 'HEAD');

		const commit = await removed(hub, before.tags('lone', 'base--dense', 'base--wide'));
		expect(await head()).toBe(commit);
		expect((await git('log', '--format=%s', initial + '..HEAD')).trim()).toBe('장면 3개 지우기');
		const gone = (await git('-c', 'core.quotepath=off', 'diff', '--name-status', initial, 'HEAD')).trim().split('\n');
		expect(gone).toEqual(['base--dense/Scene.svelte', 'base--dense/scene.ts', 'base--wide/Scene.svelte', 'base--wide/scene.ts', 'lone/Scene.svelte', 'lone/notes/기록.md', 'lone/scene.ts']
			.map((file) => 'D\tscenes/' + file));
		for (const id of ['lone', 'base--dense', 'base--wide']) expect(existsSync(join(root, 'scenes', id)), id).toBe(false);
		expect(await git('status', '--porcelain')).toBe('');
		const left = await unused(hub);
		expect(left.rows).toEqual([['base', []]]);
		const other = await removed(hub, left.tags('base'));
		expect((await git('log', '-1', '--format=%s')).trim()).toBe('장면 지우기 base');

		// 불러 쓰는 파일이 없으면 그릴 수 없으므로 후보 검사가 막는다. 그 파일이 든 장면부터 되돌리면 된다.
		expect(await answer(await send(hub, { undelete: commit }))).toEqual([422, { message: '내용 검사를 통과하지 못해 되돌리지 않았습니다.' }]);
		for (const undelete of [other, commit]) {
			const back = await send(hub, { undelete });
			expect(back.status, await back.text() + hub.output()).toBe(201);
		}
		expect((await git('log', '-2', '--format=%s')).trim().split('\n')).toEqual(['장면 3개 지우기 되돌리기', '장면 지우기 되돌리기 base']);
		expect(await git('ls-tree', '-r', 'HEAD')).toBe(entries);
		expect(await answer(await send(hub, { undelete: commit }))).toEqual([412, { message: '같은 이름의 슬라이드가 있어 되돌리지 않았습니다.' }]);
		expect((await unused(hub)).rows).toEqual(before.rows);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('요청이 틀렸거나, 변형을 함께 고르지 않았거나, 화면이 본 판이 아니거나, 모르는 파일이 있으면 아무것도 지우지 않는다', async () => {
		const { hub, git, put, head, initial, root, outside, tagOf } = await stocked();
		const { tags } = await unused(hub);
		const lone = tags('lone');
		expect(lone).toEqual([await tagOf('lone')]);
		expect((await send(hub, { remove: lone }, { origin: 'https://other.example' })).status).toBe(403);
		for (const body of [{}, { remove: [] }, { remove: [...lone, ...lone] }, { remove: [{ id: 'lone', tag: 'x' }] }, { undelete: initial }, { undelete: '--all' }]) {
			expect((await send(hub, body)).status, JSON.stringify(body)).toBe(400);
		}
		for (const id of ['lone', '_shared', 'title', '../decks']) {
			expect((await send(hub, { remove: [{ id, tag: '"' + '0'.repeat(64) + '"' }] })).status, id).toBe(412);
		}
		// 태그가 맞아도 장면이 아닌 폴더는 지우지 않는다.
		expect(await answer(await send(hub, { remove: [await tagOf('_shared')] }))).toEqual([400, { message: '삭제할 슬라이드를 확인해 주세요.' }]);
		expect(await answer(await send(hub, { remove: [...lone, ...tags('base', 'base--dense')] }))).toEqual([409, {
			message: '고른 슬라이드를 바탕으로 만든 「base--wide」도 함께 골라야 삭제할 수 있습니다.'
		}]);
		// 무시하는 파일은 커밋에 없어 되돌릴 수 없다. 감시는 숨김 파일이 생긴 장면 폴더도 다시 지으므로, 그 빌드가 끝날 때까지 묻는다.
		await put({ 'scenes/lone/.hub/draft.txt': '초안' });
		await expect.poll(async () => answer(await send(hub, { remove: lone })), { timeout: 60_000, interval: 300 }).toEqual([409, {
			message: '슬라이드 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: scenes/lone/.hub'
		}]);
		expect(existsSync(join(root, 'scenes/lone/.hub/draft.txt'))).toBe(true);
		expect(await head()).toBe(initial);

		// 장면이 아닌 폴더를 통째로 지운 커밋은, 그 안에 장면의 진입점과 이름이 같은 파일이 있었어도 되돌리지 않는다.
		await put({ 'scenes/_shared/scene.ts': 'export {};\n', 'scenes/_shared/Scene.svelte': '<p></p>\n' });
		await outside('장면이 아닌 폴더에 더한다');
		await git('rm', '-qr', 'scenes/_shared');
		const gone = await outside('장면이 아닌 폴더를 지운다');
		await expect.poll(async () => answer(await send(hub, { undelete: gone })), { timeout: 30_000 })
			.toEqual([400, { message: '슬라이드를 삭제한 커밋이 아닙니다.' }]);
		expect(await head()).toBe(gone);
	});

	it('쓰는 곳을 지울 때 다시 센다. 목록을 본 뒤에 덱이나 요청이 쓰기 시작한 장면은 어디서 쓰는지 알리고 남긴다', async () => {
		const { hub, git, head } = await stocked();
		const { tags } = await unused(hub);
		const deck = await fetch(hub.url + '/api/decks/article');
		const saved = await fetch(hub.url + '/api/decks/article', {
			method: 'PUT', body: format({ ...await deck.json(), title: '글', segments: [segment('a', 'base--wide')] }),
			headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': deck.headers.get('etag') ?? '' }
		});
		expect(saved.status, await saved.text() + hub.output()).toBe(204);
		const asked = await fetch(hub.url + '/api/requests', {
			method: 'POST', body: JSON.stringify({ deck: 'book', text: '색을 옮겨 주세요.\n표지에도.', target: { scene: 'lone' } }),
			headers: { origin: hub.url, 'content-type': 'application/json' }
		});
		expect(asked.status, await asked.text() + hub.output()).toBe(201);
		const start = await head();
		expect(await answer(await send(hub, { remove: tags('base', 'lone', 'base--wide') }))).toEqual([409, {
			message: '쓰는 곳이 있어 삭제하지 않았습니다. 「base」(슬라이드 「base--wide」), 「base--wide」(덱 「글」), 「lone」(끝나지 않은 요청 「색을 옮겨 주세요.」)',
			used: [
				{ id: 'base', name: 'base', users: '슬라이드 「base--wide」' }, { id: 'base--wide', name: 'base--wide', users: '덱 「글」' },
				{ id: 'lone', name: 'lone', users: '끝나지 않은 요청 「색을 옮겨 주세요.」' }
			]
		}]);
		expect((await unused(hub)).rows).toEqual([['base--dense', []]]);
		expect(await head()).toBe(start);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('최종본과 라이브러리, 다른 칸이 틀린 요청이 가리키는 장면도 쓰는 장면이다. 읽지 못한 요청이나 같은 칸을 두 번 적은 최종본이 있으면 아무것도 가리지 않는다', async () => {
		const [asked, pointing] = [randomUUID(), randomUUID()];
		const request = 'decks/book/requests/' + asked + '.json';
		const html = '<!doctype html><title>책</title>';
		const kept = '2026-12-28-1a2b3c4d';
		const final = 'finals/' + kept + '/deck.json';
		const { hub, head, git, tagOf, put, outside } = await stocked({
			...scene('kept'), ...scene('shown'), ...scene('waited'), ...scene('pointed'),
			['finals/' + kept + '/final.json']: format({
				v: 1, id: kept, name: '학회 발표', made: '2026-12-28T05:12:33.000Z', deck: { id: 'book', title: '책' }, commit: 'a'.repeat(40),
				html: { sha256: createHash('sha256').update(html).digest('hex'), size: Buffer.byteLength(html) }, slides: 1, stops: 1
			}),
			['finals/' + kept + '/deck.html']: html,
			[final]: format({ ...book, title: '보관한 책', segments: [segment('a', 'kept@' + 'b'.repeat(40))] }),
			'library/items/site-shown.json': format({ ...site, id: 'site-shown', title: '뽑은 그림', collected: { ...site.collected, how: 'scene:shown' } }),
			[request]: format({ id: asked, at: '어제', text: '선을 굵게 해 주세요.', target: { scene: 'waited' }, status: 'open' }),
			// 발표 화면에서 글을 가리킨 뒤 그 슬라이드를 다른 장면으로 바꿨다. 구간 a는 이제 pointed를 쓰지 않는다.
			['decks/book/requests/' + pointing + '.json']: format({
				id: pointing, at: '2026-12-28T05:12:33.000Z', text: '①을 키워 주세요.', status: 'open', target: {
					segment: 'a', marks: [{ n: 1, region: { x: 0, y: 0, w: 10, h: 10 }, object: { name: '글', code: { file: 'scenes/pointed/Scene.svelte', line: 1 } } }]
				}
			})
		});
		const start = await head();
		const before = await unused(hub);
		expect(before.rows).toEqual([['base', ['base--dense', 'base--wide']], ['base--dense', []], ['base--wide', []], ['lone', []]]);
		for (const [id, users] of [
			['kept', '최종본 「보관한 책」'], ['shown', '참고 「뽑은 그림」'], ['waited', '끝나지 않은 요청 「선을 굵게 해 주세요.」'],
			['pointed', '끝나지 않은 요청 「①을 키워 주세요.」']
		]) {
			const [status, body] = await answer(await send(hub, { remove: [await tagOf(id)] }));
			expect([status, body.used], id).toEqual([409, [{ id, name: id, users }]]);
		}
		expect(await head()).toBe(start);

		// 두 번 적은 칸은 뒤의 값만 읽힌다. 앞의 lone을 쓰지 않는 것으로 보면 안 된다.
		for (const [path, text] of [[request, '{ "target": { "scene": "lone" }'], [final, '{ "segments": [{ "scene": "lone", "scene": "title" }] }']]) {
			const good = await git('show', 'HEAD:' + path);
			await put({ [path]: text });
			const broken = await outside('파일이 깨진다');
			await expect.poll(async () => (await fetch(hub.url + '/api/scenes/unused')).json(), { timeout: 30_000 }).toMatchObject({ unread: path, scenes: null });
			expect(await answer(await send(hub, { remove: before.tags('lone') }))).toEqual([409, { message: '읽지 못한 파일이 있어 삭제하지 않았습니다: ' + path }]);
			expect(await head()).toBe(broken);
			await put({ [path]: good });
			await outside('파일을 고친다');
		}
		expect((await unused(hub)).rows).toEqual(before.rows);
	});

	it('저장 전에 연 발표가 쓰는 장면은 그 발표를 다시 열 수 있는 동안 남긴다. 후보를 검사하는 사이에 연 발표도 본다', async () => {
		const barrier = await builderBarrier();
		onTestFinished(barrier.cleanup);
		const { dir } = await tempDir('ph-removal-data-').then((made) => (onTestFinished(made.cleanup), made));
		const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
		const { hub, head, root, initial } = await stocked({}, [['--import', loader], { PH_TEST_BUILDER: barrier.builderJs, HUB_DATA_DIR: dir }]);
		const deck = await fetch(hub.url + '/api/decks/article');
		const saved = await deck.json();
		const present = async (title: string, ...scenes: string[]) => {
			const response = await fetch(hub.url + '/api/decks/article/present', {
				method: 'POST', body: format({ ...saved, title, segments: scenes.map((name, at) => segment('s' + at, name)) }),
				headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': deck.headers.get('etag') ?? '' }
			});
			const body = await response.json();
			expect(response.status, JSON.stringify(body) + hub.output()).toBe(201);
			return '/decks/article/present?copy=' + body.copy;
		};
		const before = await unused(hub);
		expect(before.rows).toEqual([['base', ['base--dense', 'base--wide']], ['base--dense', []], ['base--wide', []], ['lone', []]]);

		const events = await listen(hub, '/events');
		const open = await present('편집 중인 글', 'lone');
		await expect.poll(() => events.count('presents'), { timeout: 10_000 }).toBe(1);
		expect((await unused(hub)).rows.map(([id]) => id)).toEqual(['base', 'base--dense', 'base--wide']);
		expect(await answer(await send(hub, { remove: before.tags('lone') }))).toEqual([409, {
			message: '쓰는 곳이 있어 삭제하지 않았습니다. 「lone」(저장 전에 연 발표 「편집 중인 글」)',
			used: [{ id: 'lone', name: 'lone', users: '저장 전에 연 발표 「편집 중인 글」' }]
		}]);

		// 삭제가 후보를 검사하는 동안 다른 탭에서 그 슬라이드로 발표를 연다.
		const builds = await barrier.starts();
		await barrier.hold();
		const removing = send(hub, { remove: before.tags('base--dense') });
		await barrier.started(builds + 1);
		await present('뒤늦게 연 글', 'base--dense');
		await barrier.open();
		expect(await answer(await removing)).toEqual([409, {
			message: '쓰는 곳이 있어 삭제하지 않았습니다. 「base--dense」(저장 전에 연 발표 「뒤늦게 연 글」)',
			used: [{ id: 'base--dense', name: 'base--dense', users: '저장 전에 연 발표 「뒤늦게 연 글」' }]
		}]);
		expect(await head()).toBe(initial);
		expect(existsSync(join(root, 'scenes/base--dense/scene.ts'))).toBe(true);
		const page = await fetch(hub.url + open);
		expect([page.status, (await page.text()).includes('편집 중인 글')]).toEqual([200, true]);

		// 마지막으로 연 지 7일이 지난 발표는 다시 열 수 없으므로 그 장면을 지울 수 있다.
		const copies = join(dir, 'presents');
		const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
		for (const file of await readdir(copies, { recursive: true })) if (file.endsWith('.json')) await utimes(join(copies, file), past, past);
		const later = await unused(hub);
		expect(later.rows).toEqual(before.rows);
		expect(await removed(hub, later.tags('lone', 'base--dense'))).toBe(await head());
	});

	it('답을 잃은 화면이 물으면 제 번호의 커밋만 알려 준다. 그 사이 다른 창이 되돌린 것을 다시 지우거나, 다른 창이 다시 지운 커밋을 알려 주지 않는다', async () => {
		const { dir, hub, git, put, outside, head, initial } = await stocked();
		const { tags } = await unused(hub);
		const pair = tags('lone', 'base--dense');
		const mine = numbered();
		const asked = async ({ number } = mine) => answer(await fetch(hub.url + '/api/scenes/removals?number=' + number));
		expect(await asked()).toEqual(NOT_REMOVED);
		// 번호가 아니면 지우지도 묻지도 않는다.
		expect((await send(hub, { remove: pair }, { 'x-hub-removal': '1' })).status).toBe(400);
		expect((await fetch(hub.url + '/api/scenes/removals?number=1')).status).toBe(400);
		expect(await head()).toBe(initial);
		const first = await removed(hub, pair, mine.SEND);
		expect((await git('log', '-1', '--format=%B')).trimEnd()).toBe(['장면 2개 지우기', '', mine.trailer].join('\n'));
		// 다른 창이 같은 것을 뒤늦게 지우라고 하면 바뀌었다고 한다. 남의 삭제를 제 삭제로 알리지 않는다.
		expect((await send(hub, { remove: pair })).status).toBe(412);
		expect(await asked(numbered())).toEqual(NOT_REMOVED);
		// 허브 밖에서 고친 파일 때문에 쓰기가 잠겨도 앞의 삭제는 알려 준다.
		await put({ 'decks/article/NOTES.md': '바깥에서 고침\n' });
		await expect.poll(async () => answer(await send(hub, { remove: tags('base--wide') })), { timeout: 30_000 }).toEqual(LOCKED);
		expect(await asked()).toEqual([200, { commit: first }]);
		await git('clean', '-fq', '--', 'decks/article/NOTES.md');
		expect(await head()).toBe(first);
		await expect.poll(async () => (await send(hub, { undelete: first })).status, { timeout: 30_000 }).toBe(201);
		const restored = await head();
		expect(await asked()).toEqual(CHANGED);
		expect(await head()).toBe(restored);

		const back = (await unused(hub)).tags('lone', 'base--dense');
		expect(back).toEqual(pair);
		// 다른 창이 같은 것을 다시 지웠다. 처음 화면이 그 커밋을 받으면 남의 삭제를 되돌리게 된다.
		const other = numbered();
		const second = await removed(hub, back, other.SEND);
		expect(second).not.toBe(first);
		expect(await asked()).toEqual(CHANGED);
		expect(await asked(other)).toEqual([200, { commit: second }]);
		expect(await answer(await send(hub, { undelete: first }))).toEqual([412, { message: '되돌렸다가 다시 삭제한 슬라이드가 있어 되돌리지 않았습니다.' }]);
		expect(await head()).toBe(second);

		// 지우기 전에 갈라져 다른 파일을 고친 줄기를 합친 뒤에도 되돌릴 수 있다.
		const elsewhere = join(dir, 'other');
		await git('worktree', 'add', '-q', '-b', 'other', elsewhere, second + '^');
		await writeFile(join(elsewhere, 'decks/article/NOTES.md'), '# 다른 컴퓨터의 기록\n');
		await gitIn(elsewhere)('add', '-A');
		await gitIn(elsewhere)('commit', '-qm', '다른 컴퓨터의 커밋');
		await git('merge', '-q', '--no-ff', '--no-edit', 'other');
		await expect.poll(async () => (await send(hub, { undelete: second })).status, { timeout: 60_000 }).toBe(201);
		expect((await git('diff', '--name-status', 'other', 'HEAD')).trim()).toBe('');
		expect(await git('status', '--porcelain')).toBe('');

		// 지운 뒤에 다른 줄기와 합치면서 고쳐 남긴 것은 지워지지 않은 것이다.
		const last = numbered();
		const gone = await removed(hub, (await unused(hub)).tags('lone', 'base--dense'), last.SEND);
		const wide = numbered();
		const narrow = await removed(hub, (await unused(hub)).tags('base--wide'), wide.SEND);
		expect(await asked(wide)).toEqual([200, { commit: narrow }]);
		// 제목에 적은 번호는 보지 않는다. 본문에 그대로 옮겨 적었으면 어느 것이 그 삭제인지 가리지 않는다.
		await git('commit', '-q', '--allow-empty', '-m', '정리 (' + last.trailer + ')', '-m', wide.trailer);
		expect(await asked(last)).toEqual([200, { commit: gone }]);
		expect(await asked(wide)).toEqual(CHANGED);
		// 지운 폴더에 새 파일이 있으면 되돌릴 수 없다. 그 파일을 치우면 다시 처음 삭제 그대로다.
		await put({ 'scenes/lone/README.md': '# 새 기록\n' });
		await outside('지운 폴더에 새 파일이 생긴다');
		expect(await asked(last)).toEqual(CHANGED);
		await git('rm', '-q', 'scenes/lone/README.md');
		await outside('새 파일을 지운다');
		expect(await asked(last)).toEqual([200, { commit: gone }]);
		await gitIn(elsewhere)('commit', '-q', '--allow-empty', '-m', '다른 컴퓨터의 다음 커밋');
		await git('merge', '-q', '--no-ff', '--no-commit', 'other');
		await git('checkout', '-q', 'other', '--', 'scenes/lone', 'scenes/base--dense');
		await put({ 'scenes/lone/notes/기록.md': '# 합치며 고친 기록\n' });
		await git('add', '-A');
		await git('commit', '-q', '-m', '합치면서 장면을 남김');
		expect(await asked(last)).toEqual(CHANGED);
	});
});

it('발표에서 제외한 장에만 있는 장면도 미사용 목록에는 없다', async () => {
	const { hub } = await stocked({ [path]: format({ ...book, segments: [segment('a', 'title'), segment('b', 'graph', { skip: true })] }) });
	const ids = (await unused(hub)).rows.map(([id]) => id);
	expect(ids).toContain('lone');
	expect(ids).not.toContain('graph');
}, 120_000);
