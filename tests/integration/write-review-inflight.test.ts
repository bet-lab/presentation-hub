/** 쓰기와 검토가 같은 Git을 볼 때, 실제 기록·잠금이 있는 차례에 조회를 보낸다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createWriteService, openWriteTransaction, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const path = 'write-tests/a.json';
const seed = '{"title":"저장 전"}';
const next = '{"title":"저장 후"}';
const origin = 'https://hub.example';
const endpoint = origin + '/api/hub/write-review';
let home: Awaited<ReturnType<typeof tempDir>>;

beforeEach(async () => {
	home = await tempDir('ph-review-inflight-');
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', undefined);
});

afterEach(async () => {
	vi.unstubAllEnvs();
	await home.cleanup();
});

async function repository(name: string) {
	const root = join(home.dir, name);
	const git = gitIn(root);
	await mkdir(dirname(join(root, path)), { recursive: true });
	await git('init', '-q', '-b', 'main');
	await writeFile(join(root, path), seed);
	await git('add', path);
	await git('commit', '-qm', 'seed');
	return root;
}

async function fixture(validate = async () => true) {
	const roots = { hubRoot: await repository('hub'), contentRoot: await repository('live') };
	const git = gitIn(roots.contentRoot);
	const start = () => createWriteService(roots, { readCheckout, validate }, { testResources: true });
	const service = start();
	expect(await service.ready).toEqual({});
	const writer = await prepareWriter(roots, { readCheckout }, 'inspect');
	if ('message' in writer) throw new Error(writer.message);
	const read = (method = 'GET') => service.review(new Request(endpoint, { method }));
	const journal = join(writer.gitDir, 'hub-write.json');
	const marker = join(writer.gitDir, 'presentation-hub-writer');
	const file = join(writer.root, path);
	const expected = (await git('rev-parse', 'HEAD')).trim();
	const input = { expected, changes: [{ path, bytes: Buffer.from(next) }], message: 'save' };
	return { writer, service, start, read, git, file, marker, journal, input };
}

it.each(['recorded', 'index'])('저장 %s 단계에 겹친 GET과 HEAD는 쓰기가 끝난 판을 읽는다', async (stop) => {
	const { writer, service, read, git, journal, input } = await fixture();
	const reached = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const tx = await openWriteTransaction(writer, async (step) => {
		if (step !== stop) return;
		reached.resolve();
		await release.promise;
	});
	const saving = inWriteQueue(() => tx.save(input));
	try {
		await Promise.race([reached.promise, saving]);
		expect(existsSync(journal)).toBe(true);
		expect(existsSync(join(writer.gitDir, 'index.lock'))).toBe(stop === 'index');
		// 쓰기 콜백 밖에서 보낸 별도 요청이다. 응답을 기다리면서 쓰기를 붙잡지 않는다.
		const responses = Promise.all([read(), read('HEAD'), read()]);
		release.resolve();
		expect((await saving).problem).toBeNull();
		for (const response of await responses) {
			expect(response.headers.has('etag')).toBe(false);
			expect(await response.json()).toEqual({ state: 'clean', message: '', changes: [] });
		}
		expect(existsSync(journal)).toBe(false);
		expect(await git('show', 'HEAD:' + path)).toBe(next);
		expect(await git('status', '--porcelain')).toBe('');
	} finally {
		release.resolve();
		await saving;
		await service.close();
	}
});

it('외부 변경 승인 중 들어온 조회에는 거절을 일으킨 새 편집과 새 태그가 남는다', async () => {
	const checking = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const { service, file, read, git, input } = await fixture(async () => {
		checking.resolve();
		await release.promise;
		return true;
	});
	try {
		await writeFile(file, next);
		const tag = (await read()).headers.get('etag')!;
		const accepting = service.review(new Request(endpoint, {
			method: 'POST', body: '{"action":"accept"}',
			headers: { origin, 'content-type': 'application/json', 'if-match': tag }
		}));
		await Promise.race([checking.promise, accepting]);
		const pending = read();
		const edited = '{"title":"검사 도중 바뀐 원문"}';
		await writeFile(file, edited);
		release.resolve();
		expect((await accepting).status).toBe(412);
		const response = await pending;
		expect(response.headers.get('etag')).not.toBe(tag);
		expect(await response.json()).toMatchObject({ state: 'changed', changes: [{ path, after: edited }] });
		expect((await git('rev-parse', 'HEAD')).trim()).toBe(input.expected);
		expect(await readFile(file, 'utf8')).toBe(edited);
	} finally {
		release.resolve();
		await service.close();
	}
});

it('실제 중단과 권한 회수는 계속 막고 복구 후 새 외부 편집을 보여 준다', async () => {
	const { writer, service, start, read, file, marker, journal, input } = await fixture();
	const tx = await openWriteTransaction(writer, async (step) => {
		if (step === 'recorded') await rename(marker, marker + '.saved');
	});
	try {
		await expect(inWriteQueue(() => tx.save(input))).rejects.toThrow(/표시/);
		const record = await readFile(journal);
		const blocked = await read();
		expect(blocked.headers.has('etag')).toBe(false);
		expect(await blocked.json()).toMatchObject({ state: 'blocked', changes: [] });
		const restarted = start();
		try {
			expect(await restarted.ready).toEqual({ startBlocked: true });
			expect(await (await restarted.review(new Request(endpoint))).json()).toMatchObject({ state: 'blocked' });
			expect(existsSync(marker)).toBe(false);
			expect(await readFile(journal)).toEqual(record);
			expect(await readFile(file, 'utf8')).toBe(seed);
		} finally {
			await restarted.close();
		}
		await rename(marker + '.saved', marker);
		expect((await inWriteQueue(tx.recover)).problem).toBeNull();
		expect(existsSync(journal)).toBe(false);
		await writeFile(file, next);
		const changed = await read();
		expect(changed.headers.get('etag')).toMatch(/^"[0-9a-f]{64}"$/);
		expect(await changed.json()).toMatchObject({ state: 'changed', changes: [{ path, before: seed, after: next }] });
	} finally {
		await service.close();
	}
});

it('동기화 상태는 방금 확인한 라이브를 다시 대조하지 않고, 실행과 쓰기 뒤에는 새로 대조한다', async () => {
	const { service, read, file } = await fixture();
	const url = origin + '/api/hub/sync';
	const blocked = async (request = new Request(url)) => {
		const { writeBlocked } = await (await service.sync(request)).json() as { writeBlocked: boolean };
		return writeBlocked;
	};
	const tag = '"' + createHash('sha256').update(seed).digest('hex') + '"';
	try {
		expect(await (await read()).json()).toMatchObject({ state: 'clean' });
		await writeFile(file, '{"title":"밖에서 고침"}');
		expect(await blocked()).toBe(false);
		expect(await blocked(new Request(url, { method: 'POST', headers: { origin } }))).toBe(true);
		// 새 대조가 변경을 찾았으면 앞서 확인한 값으로 돌아가지 않는다.
		expect(await blocked()).toBe(true);

		await writeFile(file, seed);
		expect(await (await read()).json()).toMatchObject({ state: 'clean' });
		const saved = await service.testResource(new Request(origin + '/api/hub/write-tests/a', {
			method: 'PUT', body: next, headers: { origin, 'content-type': 'application/json', 'if-match': tag }
		}), 'a');
		expect(saved.status).toBe(204);
		await writeFile(file, '{"title":"저장 뒤 밖에서 고침"}');
		expect(await blocked()).toBe(true);
	} finally {
		await service.close();
	}
});
