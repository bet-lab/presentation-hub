/** 쓰지 않는 장면을 가리고 지우고 되돌리는 길을 빌드한 허브와 실제 Git으로 대조한다. 쓰는 곳은 덱의 버전, 요청, 변형, 불러 쓰는 파일까지 센다. */
import { existsSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Hub } from '../helpers/hub.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { book, fixture, format, path } from './deck-save-fixture.ts';

type Unused = { writable: boolean; held: boolean; message: string | null; scenes: { id: string; name: string; with: string[]; tag: string }[] | null };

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
async function stocked() {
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
		[path]: format({ ...book, segments: [segment('a', 'title'), segment('b', 'graph', { takes: [atlas, { id: 'now', name: '그래프', use: true }] })] })
	});
	await chmod(join(repo.root, 'scenes/lone/notes/기록.md'), 0o755);
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '장면');
	return { ...repo, put, initial: await repo.head(), hub: await repo.start() };
}

/** 감시 빌드가 지금 파일을 담을 때까지 기다린 목록이다. */
async function unused(hub: Hub) {
	let last: Unused | undefined;
	await expect.poll(async () => {
		const response = await fetch(hub.url + '/api/scenes/unused');
		expect(response.status, hub.output()).toBe(200);
		last = await response.json();
		return last?.message;
	}, { timeout: 60_000, interval: 300 }).toBeNull();
	const scenes = last?.scenes ?? [];
	return {
		rows: scenes.map(({ id, with: others }) => [id, others]),
		tags: (...ids: string[]) => ids.map((id) => ({ id, tag: scenes.find((entry) => entry.id === id)?.tag }))
	};
}
const send = (hub: Hub, body: object, headers: Record<string, string> = {}) => fetch(hub.url + '/api/scenes/removals', {
	method: 'POST', body: JSON.stringify(body), headers: { origin: hub.url, 'content-type': 'application/json', ...headers }
});
const answer = async (response: Response) => [response.status, await response.json()];
async function removed(hub: Hub, remove: object[]) {
	const [status, body] = await answer(await send(hub, { remove }));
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
		const { hub, put, head, initial, root } = await stocked();
		const { tags } = await unused(hub);
		const lone = tags('lone');
		expect((await send(hub, { remove: lone }, { origin: 'https://other.example' })).status).toBe(403);
		for (const body of [{}, { remove: [] }, { remove: [...lone, ...lone] }, { remove: [{ id: 'lone', tag: 'x' }] }, { undelete: initial }, { undelete: '--all' }]) {
			expect((await send(hub, body)).status, JSON.stringify(body)).toBe(400);
		}
		for (const id of ['lone', '_shared', 'title', '../decks']) {
			expect((await send(hub, { remove: [{ id, tag: '"' + '0'.repeat(64) + '"' }] })).status, id).toBe(412);
		}
		expect(await answer(await send(hub, { remove: [...lone, ...tags('base', 'base--dense')] }))).toEqual([409, {
			message: '고른 슬라이드를 바탕으로 만든 「base--wide」도 함께 골라야 삭제할 수 있습니다.'
		}]);
		// 무시하는 파일은 커밋에 없어 되돌릴 수 없다.
		await put({ 'scenes/lone/.hub/draft.txt': '초안' });
		expect(await answer(await send(hub, { remove: lone }))).toEqual([409, {
			message: '슬라이드 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: scenes/lone/.hub'
		}]);
		expect(existsSync(join(root, 'scenes/lone/.hub/draft.txt'))).toBe(true);
		expect(await head()).toBe(initial);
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
			message: '「base」: 슬라이드 「base--wide」 / 「base--wide」: 덱 「글」 / 「lone」: 끝나지 않은 요청 「색을 옮겨 주세요.」에서 쓰고 있어 삭제하지 않았습니다.',
			used: [
				{ id: 'base', name: 'base', users: '슬라이드 「base--wide」' }, { id: 'base--wide', name: 'base--wide', users: '덱 「글」' },
				{ id: 'lone', name: 'lone', users: '끝나지 않은 요청 「색을 옮겨 주세요.」' }
			]
		}]);
		expect((await unused(hub)).rows).toEqual([['base--dense', []]]);
		expect(await head()).toBe(start);
		expect(await git('status', '--porcelain')).toBe('');
	});
});
