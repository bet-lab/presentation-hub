/** 실제 어댑터와 빌더를 띄운다. 허브가 읽을 내용과 작업 사본은 예제에서 만든 임시 Git이다. */
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import {
	commandCheckout, HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, HUB_EXPERIMENT_PATH, readExperimentCommandResponse
} from '../../src/slices/content-landing/index.server.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

it('충돌 표시는 작업 사본에만 남고, 작업 공간은 고정한 덱과 세대를 함께 읽거나 503으로 멈춘다', async () => {
	const repo = await contentRepo();
	const home = dirname(repo.root);
	const copies = async () => (await readdir(home)).filter((name) => name.startsWith('ph-workspace-read-'));
	const open = () => startHub({
		content: repo.root,
		env: { TMPDIR: home, HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '120000', HUB_WATCH_LIMIT: '1' }
	});
	let server: Hub | undefined;
	try {
		await repo.addWorktree('other', 'other');
		server = await open();
		const name = 'trial';
		const path = 'decks/demo/deck.json';
		const root = repo.root + '.workspaces/' + name;
		const file = join(root, path);
		const post = async (body: object) => {
			if (!server) throw new Error('허브를 시작하지 않았습니다.');
			const response = await fetch(server.url + HUB_EXPERIMENT_PATH, {
				method: 'POST', body: JSON.stringify(body),
				headers: { origin: server.url, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION }
			});
			const result = readExperimentCommandResponse(await response.json());
			expect(response.status, JSON.stringify(result)).toBe(200);
			return result;
		};
		const command = async (action: string, detail = {}) => {
			const here = await commandCheckout(root, process.env);
			if (!here) throw new Error('실험 체크아웃이 없습니다.');
			return post({ action, branch: here.branch, checkout: here.checkout, ...detail });
		};
		const get = async (part: string, status = 200) => {
			if (!server) throw new Error('허브를 시작하지 않았습니다.');
			const response = await fetch(server.url + '/w/' + name + '/' + part);
			const text = await response.text();
			expect(response.status, part).toBe(status);
			expect(text).not.toContain(root);
			return text;
		};
		const present = 'decks/demo/present';
		const documents = [present, 'decks/demo/card', 'decks/demo/capture', 'decks/demo/presenter', 'decks.json'];
		const read = () => Promise.all(documents.map((part) => get(part)));
		await post({ action: 'try', name });
		const original = await readFile(file, 'utf8');
		const deck = (title: string) => original.replace('작은 규칙이 만드는 무늬', title);
		await writeFile(file, deck('실험 표지'));
		await command('save');
		const tag = createHash('sha256').update(await readFile(file)).digest('hex');
		const again = '?source=saved';
		for (const route of [present, 'decks/demo/presenter']) documents.push(route + '?saved=' + tag, route + again);
		const old = '?at=' + (await gitIn(root)('rev-parse', 'HEAD')).trim();
		await writeFile(join(repo.root, path), deck('라이브 표지'));
		const scene = 'scenes/sample-card/Scene.svelte';
		const changed = await readFile(join(repo.root, scene), 'utf8') + '\n<!-- 새 장면 -->\n';
		await writeFile(join(repo.root, scene), changed);
		await repo.git('commit', '-qam', '라이브에서 같은 덱과 다른 장면 변경');
		const before = await read();
		for (const page of before) expect(page).toContain('실험 표지');
		const version = () => Promise.all(['stops', 'capture'].map((view) => get('decks/demo/' + view + old)));
		const saved = await version();
		expect(await command('catchup')).toMatchObject({ active: true, unresolved: [{ path, kind: 'text' }] });
		expect(await readFile(join(root, scene), 'utf8')).toBe(changed);
		const conflict = await readFile(file, 'utf8');
		expect(conflict).toContain('<<<<<<<');
		expect(await read()).toEqual(before);
		const probe = await fetch(server.url + '/w/' + name + '/decks/demo/presenter' + again, { method: 'HEAD' });
		expect(probe.status).toBe(200);
		expect(probe.headers.get('x-presenter-tag')).toBe('"' + tag + '"');
		await get(present + '?saved=' + '0'.repeat(64), 409);
		// 이력에 든 판도 계속 연다. 그림은 판을 찾은 뒤에야 견줄 입력이 다르다고 답한다.
		expect(await version()).toEqual(saved);
		await get('decks/demo/thumbnails/1' + old + '&comparison=' + '0'.repeat(64), 409);
		expect(await readFile(file, 'utf8')).toBe(conflict);
		await writeFile(file, deck('아직 확정하지 않은 표지'));
		expect(await read()).toEqual(before);
		expect(await copies()).toHaveLength(1);
		const here = await commandCheckout(root, process.env);
		if (!here) throw new Error('실험 체크아웃이 없습니다.');
		const journal = join(here.gitDir, 'hub-catchup.json');
		const valid = await readFile(journal);
		await writeFile(journal, '{');
		await get(present, 503);
		await get(present + again, 503);
		await writeFile(journal, valid);
		expect(await get(present)).toBe(before[0]);
		expect(await command('abort')).toMatchObject({ active: false });
		expect(await copies()).toEqual([]);
		expect(await readFile(file, 'utf8')).toBe(deck('실험 표지'));
		expect(await get(present)).toBe(before[0]);

		expect(await command('catchup')).toMatchObject({ active: true });
		expect(await get(present)).toBe(before[0]);
		expect((await fetch(server.url + '/w/other/decks.json')).status).toBe(200);
		await get(present, 503);
		expect(await copies()).toEqual([]);
		await server.close();
		server = await open();
		await get(present, 503);
		await get(present + again, 503);
		await get('decks.json', 503);
		expect(await readFile(file, 'utf8')).toBe(conflict);
		await command('resolve', { path, choice: 'theirs', force: false });
		await get(present, 503);
		expect(await command('save')).toMatchObject({ active: false });
		const after = await get(present);
		expect(after).toContain('라이브 표지');
		expect(await get(present + again)).toContain('라이브 표지');
		await get(present + '?saved=' + tag, 409);
		const previous = before[0]?.match(/<base href="\/g\/[a-f0-9]{16}\/">/)?.[0];
		expect(previous).toBeDefined();
		expect(after).not.toContain(previous);
	} finally {
		await server?.close();
		await repo.cleanup();
	}
});
