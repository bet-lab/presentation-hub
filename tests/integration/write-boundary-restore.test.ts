import { chmod, lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const endpoint = '/api/hub/write-review';
const absent = (path: string) => expect(lstat(path)).rejects.toMatchObject({ code: 'ENOENT' });

function discard(origin: string, tag: string) {
	return fetch(origin + endpoint, {
		method: 'POST', body: '{"action":"discard"}',
		headers: { origin, 'if-match': tag, 'content-type': 'application/json' }
	});
}

it.each(['공용 훅', '연결 워크트리 표시'])('버리기 중단 뒤 %s이 사라지면 다시 설치하거나 게시하지 않는다', { timeout: 120_000 }, async (missing) => {
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const home = dirname(repo.root);
		const env = { HOME: home, XDG_CONFIG_HOME: home, HUB_WRITER_HOOK_PROOF: '' };
		const linked = missing === '연결 워크트리 표시';
		const content = linked ? join(home, 'linked live') : repo.root;
		if (linked) {
			await repo.git('switch', '-c', 'personal');
			await repo.git('worktree', 'add', content, 'main');
		}
		const git = gitIn(content);
		const admin = (await git('rev-parse', '--absolute-git-dir')).trimEnd();
		const record = join(admin, 'hub-restore');
		const saved = join(record, 'old-0');
		const permission = linked ? join(admin, 'presentation-hub-writer') : join(repo.root, '.git/hooks/pre-commit');
		const file = join(content, 'decks/demo/deck.json');
		const original = await readFile(file, 'utf8');
		const edited = JSON.stringify({ ...JSON.parse(original), title: '버리기 직전의 원문' });
		hub = await startHub({
			content, env: { ...env, PH_INTERRUPT_AFTER_RENAME: saved },
			nodeArgs: ['--import', join(HUB, 'tests/helpers/write-interrupt.ts')]
		});
		expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
		const state = async () => ({ head: await git('rev-parse', 'HEAD'), index: await readFile(join(admin, 'index')) });
		const before = await state();
		await writeFile(file, edited);
		await chmod(file, 0o700);
		const review = await fetch(hub.url + endpoint);
		expect(await review.json()).toMatchObject({ state: 'changed' });
		const tag = review.headers.get('etag')!;
		await expect(discard(hub.url, tag)).rejects.toThrow();
		await hub.close();
		hub = undefined;
		await absent(join(admin, 'hub-write.json'));
		await absent(file);
		const plan = await readFile(join(record, 'plan.json'));
		expect(await readFile(saved, 'utf8')).toBe(edited);
		await rename(permission, permission + '.saved');

		hub = await startHub({ content, env });
		const blocked = await fetch(hub.url + endpoint);
		expect(blocked.headers.has('etag')).toBe(false);
		expect(await blocked.json()).toEqual({ state: 'blocked', changes: [], message: expect.any(String) });
		expect((await discard(hub.url, tag)).status).toBe(503);
		for (const path of ['/decks.json', '/decks/demo/present', '/decks/demo/presenter', '/decks/demo/card']) {
			expect((await fetch(hub.url + path)).status, path).toBe(503);
		}
		await hub.close();
		hub = undefined;
		await absent(permission);
		await absent(file);
		expect(await readFile(saved, 'utf8')).toBe(edited);
		expect((await lstat(saved)).mode & 0o777).toBe(0o700);
		expect(await readFile(join(record, 'plan.json'))).toEqual(plan);
		expect(await state()).toEqual(before);

		await rename(permission + '.saved', permission);
		hub = await startHub({ content, env });
		const resumed = await fetch(hub.url + endpoint);
		expect(await resumed.json()).toMatchObject({ state: 'changed' });
		expect(await readFile(file, 'utf8')).toBe(edited);
		expect((await lstat(file)).mode & 0o777).toBe(0o700);
		await absent(record);
		expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
		expect((await discard(hub.url, resumed.headers.get('etag')!)).status).toBe(204);
		expect(await readFile(file, 'utf8')).toBe(original);
		expect(await state()).toEqual(before);
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});
