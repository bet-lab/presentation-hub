/** 작업 공간의 덱 한 개 변경이 라이브나 이웃 작업 공간에서 재빌드와 중복 알림을 일으키지 않는지 본다. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, openWriteTransaction, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';
import { cli } from './theme-fixture.ts';

/** 초기 인사를 모두 받은 뒤부터 세며 한 덩어리에 여러 이벤트가 와도 구분한다. */
async function listen(base: string, live = false) {
	const response = await fetch(base + '/events');
	const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader) throw new Error('알림을 열 수 없습니다.');
	let text = '';
	const done = (async () => {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) return;
			text += chunk.value;
		}
	})();
	onTestFinished(async () => { await reader.cancel(); await done; });
	const events = () => [...text.matchAll(/^event: (.+)\ndata: (.+)\n\n/gm)].map(([, event, data]) => ({ event, data: JSON.parse(data) }))
		.filter(({ event }) => event !== 'subscribed');
	await expect.poll(() => events().map(({ event }) => event), { timeout: 10_000 }).toEqual(live ? ['build', 'decks'] : ['build']);
	text = '';
	return events;
}

it('각 소유자의 덱만 변경하면 해당 공간에만 decks를 보낸다. 실험은 저장한 커밋도 알리고, CSS 변경만 세대를 바꾼다', async () => {
	const repo = await contentRepo();
	onTestFinished(repo.cleanup);
	const home = dirname(repo.root);
	vi.stubEnv('HOME', home);
	vi.stubEnv('XDG_CONFIG_HOME', home);
	onTestFinished(() => { vi.unstubAllEnvs(); });
	const direct = await repo.addWorktree('direct', 'direct');
	const managed = await inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: repo.root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const tree = await owner.take(live, 'managed', 'hub');
		if ('message' in tree) throw new Error(tree.message);
		return tree;
	});
	const hub = await startHub({ content: repo.root, env: { HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true' } });
	onTestFinished(hub.close);
	await cli(hub, home, 0, 'try', 'paper');
	expect((await fetch(hub.url + '/decks.json')).status, hub.output()).toBe(200);
	const live = await listen(hub.url, true);
	const path = 'decks/pages/deck.json';
	const notice = { event: 'decks', data: { revision: expect.any(String), tags: { pages: expect.stringMatching(/^"[a-f0-9]{64}"$/) } } };
	// 목록과 그림은 파일이 바뀔 때, HEAD를 읽는 편집기는 실험 저장이 커밋될 때 갱신한다.
	const saved = { event: 'decks', data: { revision: expect.any(String), saved: true } };
	const expected = (name: string) => name === 'paper' ? [notice, saved] : [notice];
	const streams = new Map<string, Awaited<ReturnType<typeof listen>>>();
	const roots = { direct, paper: repo.root + '.workspaces/paper', managed: managed.root };
	for (const name of Object.keys(roots)) {
		const base = hub.url + '/w/' + name;
		expect((await fetch(base + '/decks.json')).status, hub.output()).toBe(200);
		streams.set(name, await listen(base));
	}
	for (const [name, root] of Object.entries(roots)) {
		const base = hub.url + '/w/' + name;
		const stops = async () => (await fetch(base + '/decks/pages/stops')).json();
		const before = await stops();
		expect(before.stops).toBe(11);
		expect(before.generation).toMatch(/^[a-f0-9]{16}$/);
		const deck = JSON.parse(await readFile(join(root, path), 'utf8'));
		const bytes = Buffer.from(JSON.stringify({ ...deck, title: name, theme: 'night-field', segments: deck.segments.slice(0, 1) }));
		if (name === 'managed') {
			const saved = await inWriteQueue(async () => {
				const tx = await openWriteTransaction(managed);
				return tx.save({ expected: (await tx.inspect()).head, changes: [{ path, bytes }], message: '실험 덱 수정' });
			});
			expect(saved.problem).toBeNull();
		} else if (name === 'paper') {
			await writeFile(join(root, path), bytes);
			await cli(hub, root, 0, 'save');
		} else {
			await writeFile(join(root, path + '.part'), bytes);
			await rename(join(root, path + '.part'), join(root, path));
		}
		await expect.poll(() => streams.get(name)?.(), { timeout: 10_000 }).toEqual(expected(name));
		const after = await stops();
		expect(after.generation).toBe(before.generation);
		expect(after.input).not.toBe(before.input);
		expect(after.stops).toBe(1);
		const library = await (await fetch(hub.url + '/api/w/' + name + '/library')).json();
		expect(library.usage).toContainEqual(expect.objectContaining({ item: 'site-cellular-patterns', decks: ['pages'] }));
	}
	// 무응답 시간으로 중복을 판정하지 않고, 실제 CSS 빌드가 완료된 뒤까지 네 구독을 대조한다.
	const css = join(direct, 'themes/paper-register/theme.css');
	await writeFile(css, (await readFile(css, 'utf8')) + '\n/* 덱 감시 대조 */\n');
	await expect.poll(() => streams.get('direct')?.(), { timeout: 30_000 }).toEqual([
		...expected('direct'), { event: 'build', data: expect.objectContaining({ ok: true }) }
	]);
	expect(streams.get('paper')?.()).toEqual(expected('paper'));
	expect(streams.get('managed')?.()).toEqual(expected('managed'));
	expect(live()).toEqual([]);
}, 120_000);
