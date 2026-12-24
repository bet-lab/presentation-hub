/** 빌드한 허브와 실제 명령, 실제 Chrome으로 장면을 고쳐 검사하고 반영한다. 통과한 그림은 반영할 때 다시 그리지 않는다. */
import { cp, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { FIXTURE_CONTENT, HUB } from '../helpers/build.ts';
import { cli, fixture } from './theme-fixture.ts';

it('고친 장면만 그려 기록하고, 넘치는 장면은 기록하지 않으며 반영도 막는다', async () => {
	const { root, dir, git, head, start } = await fixture();
	await cp(join(HUB, 'examples/content/scenes/sample-card'), join(root, 'scenes/sample-card'), { recursive: true });
	await cp(join(HUB, 'examples/content/scenes/sample-card'), join(root, 'scenes/other-card'), { recursive: true });
	const other = join(root, 'scenes/other-card/scene.ts');
	await writeFile(other, (await readFile(other, 'utf8')).replace("'sample-card'", "'other-card'"));
	await cp(join(FIXTURE_CONTENT, 'tsconfig.json'), join(root, 'tsconfig.json'));
	await git('add', '-A');
	await git('commit', '-qm', '장면');
	const cache = join(dir, 'cache');
	const hub = await start(root, undefined, { HUB_CACHE_DIR: cache });
	const record = join(cache, 'scene-passes.txt');
	const lines = async () => (await readFile(record, 'utf8')).trimEnd().split('\n');

	// 라이브의 장면은 이미 통과한 것이다. 덱만 고친 저장은 아무것도 그리지 않는다
	const at = hub.url + '/api/decks/book';
	const current = await fetch(at);
	const saved = await fetch(at, {
		method: 'PUT', body: (await current.text()).replace('"title": "책"', '"title": "고친 책"'),
		headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': current.headers.get('etag') ?? '' }
	});
	expect(saved.status, hub.output()).toBe(204);
	expect(await git('show', 'HEAD:decks/book/deck.json')).toContain('고친 책');
	await expect(stat(record)).rejects.toMatchObject({ code: 'ENOENT' });

	await cli(hub, dir, 0, 'try', 'paper');
	const draft = root + '.workspaces/paper';
	const component = join(draft, 'scenes/sample-card/Scene.svelte');
	const good = (await readFile(component, 'utf8')).replace('56px', '48px');
	await writeFile(component, good);
	expect(await cli(hub, draft, 0, 'check')).toContain('검사 통과');
	const passed = await lines();
	// 고친 장면 하나 × 테마 셋(default, ink, old) × 캔버스 둘
	expect(passed).toHaveLength(6);

	await writeFile(component, good.replace('margin: 0;', 'margin: 0; width: 20px; white-space: nowrap; overflow: hidden;'));
	expect(await cli(hub, draft, 1, 'check')).toContain('sample-card');
	expect(await cli(hub, draft, 1, 'land')).toContain('검사를 통과하지 못했습니다');
	expect(await lines()).toEqual(passed);

	await writeFile(component, good);
	await cli(hub, draft, 0, 'save');
	const before = await stat(record);
	expect(await cli(hub, draft, 0, 'land')).toContain('라이브에 반영했습니다');
	expect(await git('show', (await head()) + ':scenes/sample-card/Scene.svelte')).toContain('48px');
	// 새로 통과한 것이 없으면 기록을 다시 쓰지 않는다
	expect((await stat(record)).mtimeMs).toBe(before.mtimeMs);
}, 300_000);
