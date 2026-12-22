/** 같은 실험의 저장과 수집은 이미 있던 문제와 이번 계획에서 끊긴 출처를 구별한다. */
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { collectReferences } from '../../src/slices/content-landing/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { cli, fixture, ink, meta, put, site, tokens } from './theme-fixture.ts';

const script = 'document.title = "종이";';
const canvas = (piece: string) => '<template id="' + piece + '">종이</template><script src="canvas.js"></script>';

it('미완성 테마 옆에 참고를 수집해도 이미 있던 문제와 함께 새로 사라진 조각을 놓치지 않는다', { timeout: 120_000 }, async () => {
	const repo = await fixture();
	const hub = await repo.start();
	await cli(hub, repo.dir, 0, 'try', 'collect');
	const cwd = repo.root + '.workspaces/collect';
	const git = gitIn(cwd);
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	await put(cwd, ink, { ...meta, sources: [], reinterpret: [] });
	await cli(hub, cwd, 0, 'save');
	const before = await head();
	const folder = join(repo.dir, 'paper');
	await put(folder, 'index.html', canvas('first'));
	await put(folder, 'canvas.js', script);
	const result = await run(process.execPath, [
		join(HUB, 'build/ref.js'), 'canvas', folder, '--from', site.id, '--server', hub.url
	], cwd);
	expect(result.code, result.output + hub.output()).toBe(0);
	expect(result.output).toContain('taste-paper');
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(before);
	expect(await cli(hub, cwd, 1, 'check')).toContain(ink + '#/sources');

	const item = 'taste-paper';
	const first = { item, piece: 'first', took: 'PRIVATE_TOOK' };
	const missing = { item, piece: 'lost', took: 'PRIVATE_TOOK' };
	const files = [
		{ path: 'library/items/taste-paper.json', replace: true, text: JSON.stringify({
			...site, id: item, kind: 'taste', from: site.id, detail: { folder: 'library/taste/paper', pieces: ['second'] }
		}) },
		{ path: 'library/taste/paper/index.html', replace: true, text: canvas('second') },
		{ path: 'library/taste/paper/canvas.js', replace: true, text: script }
	];
	const collect = () => collectReferences({ cwd, env: process.env, server: hub.url }, async () => ({ files }));
	for (const [file, value] of [
		[ink, { ...meta, sources: [missing, first] }],
		[ink, { ...meta, sources: [missing, first], reinterpret: [] }],
		[ink, { ...meta, sources: [{}, first] }],
		[tokens, { sources: [missing, first], reinterpret: [] }],
		[tokens, { sources: [{}, first], reinterpret: [] }]
	] as const) {
		if (file === tokens) await put(cwd, ink, meta);
		await put(cwd, file, value);
		await cli(hub, cwd, 0, 'save');
		const previous = await head();
		await expect(collect()).rejects.toThrow('[theme-source] ' + file + '#/sources/1/piece');
		expect(await head()).toBe(previous);
		expect(await git('status', '--porcelain')).toBe('');
	}
	await put(cwd, tokens, { sources: [missing], reinterpret: [] });
	await cli(hub, cwd, 0, 'save');
	expect((await collect()).commit).toBe(await head());
	expect(await cli(hub, cwd, 1, 'land')).toContain(tokens + '#/sources/0/piece');
	expect(await repo.head()).toBe(repo.initial);
});
