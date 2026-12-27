import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

it('관리자가 준 진단값은 서버에서만 사용하고 쓰기 직전에 훅을 다시 대조한다', { timeout: 120_000 }, async () => {
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const home = dirname(repo.root);
		const hook = join(home, 'hooks/pre-commit');
		const log = join(home, 'children');
		const env = { HOME: home, XDG_CONFIG_HOME: home, PATH: process.env.PATH };
		await mkdir(dirname(hook));
		await writeFile(hook, '#!/bin/sh\nexec "$(git rev-parse --git-common-dir)/hooks/pre-commit"\n', { mode: 0o700 });
		await writeFile(join(home, '.gitconfig'), '[core]\n\thooksPath = ~/hooks\n', { flag: 'wx' });
		const { stdout } = await promisify(execFile)(process.execPath, ['scripts/verify-writer-hook.ts', '--trust', hook], { env });
		const proof = stdout.trim();
		hub = await startHub({
			content: repo.root,
			nodeArgs: ['--import', join(HUB, 'tests/helpers/write-child-env.ts')],
			env: { HOME: home, XDG_CONFIG_HOME: home, PH_WRITE_CHILD_LOG: log, HUB_WRITER_HOOK_PROOF: proof }
		});
		const origin = hub.url;
		const url = origin + '/api/hub/write-review';
		expect(await (await fetch(url)).json()).toMatchObject({ state: 'clean' });
		// 테마 화면은 첫 빌드를 기다린다. 빌더에게 넘긴 환경은 그때 적힌다
		expect((await fetch(origin + '/themes')).status).toBe(200);
		const file = join(repo.root, 'decks/demo/deck.json');
		const original = await readFile(file, 'utf8');
		const accept = async (text: string) => {
			await writeFile(file, text);
			const review = await fetch(url);
			expect(await review.json()).toMatchObject({ state: 'changed' });
			return fetch(url, {
				method: 'POST', body: '{"action":"accept"}',
				headers: { origin, 'content-type': 'application/json', 'if-match': review.headers.get('etag')! }
			});
		};
		expect((await accept(original + ' ')).status).toBe(204);
		const saved = await repo.git('rev-parse', 'HEAD');
		await writeFile(hook, '#!/bin/sh\nexit 0\n');
		const refused = await accept(original);
		expect(refused.status).toBe(403);
		expect((await refused.text() + hub.output()).includes(proof)).toBe(false);
		expect(await repo.git('rev-parse', 'HEAD')).toBe(saved);
		expect(await readFile(file, 'utf8')).toBe(original);
		const calls = (await readFile(log, 'utf8')).trim().split('\n');
		expect([...new Set(calls.filter((line) => line.endsWith(' inherited')))]).toEqual([]);
		expect(calls).toEqual(expect.arrayContaining(['git clean', 'builder clean', 'candidate clean']));
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});
