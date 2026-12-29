/** 첫 설치 도중의 라이브 대조와 설치가 끝난 뒤의 판정을 실제 Git과 쓰기 큐에서 구분한다. */
import { readFile, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { HUB } from '../helpers/build.ts';
import { fixture } from './deck-save-fixture.ts';

const origin = 'https://hub.example';

/** 빌드가 첫 설치를 마칠 때 파일을 치우거나 같은 자리에 외부 변경을 남긴다. */
async function installing(finish: (file: string, root: string) => Promise<void>) {
	const { root, close, head, initial } = await fixture();
	const file = join(root, '_tmp_install');
	const service = createWriteService({ hubRoot: HUB, contentRoot: root }, {
		readCheckout, validate: async () => true,
		firstBuild: () => finish(file, root),
		experiments: {
			prepare: async () => true, authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
			builds: { pause: async () => {}, resume: async () => {}, errors: async () => [] }
		}
	}, { testResources: false });
	close.push(service.close);
	expect(await service.ready).toEqual({});
	const experiments = (signal?: AbortSignal) => service.browserExperiments(new Request(origin + '/api/experiments', { signal }));
	const review = (signal?: AbortSignal) => service.review(new Request(origin + '/api/hub/write-review', { signal }));
	return { file, root, head, initial, experiments, review, service };
}

it.each(['실험', '쓰기 상태'])('%s 조회가 첫 설치 파일만 사라지면 바로 열리고, 이후 같은 이름의 외부 파일은 그대로 막는다', async (kind) => {
	// 조회가 쓰기 차례를 붙들고 있다면 여기서 큐에 들어갈 수 없다.
	const { file, head, initial, experiments, review } = await installing((file) => inWriteQueue(() => unlink(file)));
	const read = kind === '실험' ? experiments : review;
	const clean = kind === '실험' ? 'live' : 'clean';
	// 깨끗하면 아직 설치할 파일이 없을 때도 빌드를 기다리지 않는다.
	expect(await (await read()).json()).toMatchObject({ state: clean });
	await writeFile(file, '설치 중');
	const response = await read();
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ state: clean });
	await writeFile(file, '외부 수정');
	expect((await experiments()).status).toBe(409);
	expect(await (await review()).json()).toMatchObject({ state: 'blocked', files: { count: 1, names: [] } });
	expect(await readFile(file, 'utf8')).toBe('외부 수정');
	expect(await head()).toBe(initial);
});

it.each(['실험', '쓰기 상태'])('%s 조회가 첫 설치 중 같은 이름에 남은 외부 편집을 거절하고 보존한다', async (kind) => {
	const { file, head, initial, experiments, review } = await installing((file) => writeFile(file, '바깥에서 고침'));
	await writeFile(file, '설치 중');
	if (kind === '실험') expect((await experiments()).status).toBe(409);
	else {
		const response = await review();
		expect(response.headers.has('etag')).toBe(false);
		expect(await response.json()).toMatchObject({ state: 'blocked', files: { count: 1, names: [] } });
	}
	expect(await readFile(file, 'utf8')).toBe('바깥에서 고침');
	expect(await head()).toBe(initial);
});

it.each(['실험', '쓰기 상태'])('%s 조회는 설치 중 회수한 쓰기 표시를 되살리거나 허가로 쓰지 않는다', async (kind) => {
	const { file, root, experiments, review } = await installing(async (file, root) => {
		await unlink(file);
		await unlink(join(root, '.git/presentation-hub-writer'));
	});
	await writeFile(file, '설치 중');
	if (kind === '실험') expect((await experiments()).status).toBe(403);
	else expect(await (await review()).json()).toMatchObject({ state: 'blocked' });
	await expect(readFile(join(root, '.git/presentation-hub-writer'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it.each([
	['실험', 'index.lock'], ['실험', 'hub-write.json'], ['쓰기 상태', 'index.lock'], ['쓰기 상태', 'hub-write.json']
])('%s 조회가 설치 뒤에 남은 %s 파일을 다시 확인하고 보존한다', async (kind, name) => {
	const { file, root, review, experiments } = await installing(async (file, root) => {
		await unlink(file);
		const record = join(root, '.git', name);
		await writeFile(record, '다른 작업');
		await utimes(record, 0, 0);
	});
	await writeFile(file, '설치 중');
	const response = kind === '실험' ? await experiments() : await review();
	if (kind === '실험') expect(response.status).toBe(409);
	else expect(await response.json()).toMatchObject({ state: 'blocked', changes: [] });
	expect(response.headers.has('etag')).toBe(false);
	expect(await readFile(join(root, '.git', name), 'utf8')).toBe('다른 작업');
});

it('스테이징한 파일은 설치로 보지 않고 두 조회 모두 거절한다', async () => {
	const { file, root, experiments, review } = await installing((file) => unlink(file));
	await writeFile(file, '스테이징');
	const git = gitIn(root);
	await git('add', '_tmp_install');
	expect((await experiments()).status).toBe(409);
	expect(await (await review()).json()).toMatchObject({ state: 'blocked', message: expect.stringContaining('스테이징') });
	expect(await readFile(file, 'utf8')).toBe('스테이징');
	expect(await git('show', ':_tmp_install')).toBe('스테이징');
});

it('설치를 기다리던 실험 조회가 끊겨도 쓰기 상태를 함께 기다리던 다른 조회는 끝까지 읽는다', async () => {
	const begun = Promise.withResolvers<void>();
	const done = Promise.withResolvers<void>();
	const { file, experiments, review } = await installing(async (file) => {
		begun.resolve();
		await done.promise;
		await unlink(file);
	});
	await writeFile(file, '설치 중');
	const gone = new AbortController();
	const reading = experiments(gone.signal);
	try {
		expect(await Promise.race([begun.promise, reading])).toBeUndefined();
		const shared = [review(gone.signal), review()];
		gone.abort();
		expect((await reading).status).toBe(503);
		done.resolve();
		for (const response of await Promise.all(shared)) expect(await response.json()).toMatchObject({ state: 'clean' });
	} finally {
		done.resolve();
	}
});

it('조회가 기다린 첫 설치로 변경 요청의 첫 빌드 확인을 대신하지 않는다', async () => {
	let installed = false;
	const { file, service, experiments, head, initial } = await installing(async (file) => {
		if (installed) throw new Error('빌드 확인 실패');
		await unlink(file);
		installed = true;
	});
	await writeFile(file, '설치 중');
	expect((await experiments()).status).toBe(200);
	const response = await service.review(new Request(origin + '/api/hub/write-review', {
		method: 'POST', headers: { origin, 'content-type': 'application/json', 'if-match': '"' + 'a'.repeat(64) + '"' },
		body: JSON.stringify({ action: 'accept' })
	}));
	expect(response.status).toBe(503);
	expect(await head()).toBe(initial);
});

it('첫 빌드의 완료를 확인하지 못하면 두 조회 모두 확인할 판을 주지 않는다', async () => {
	const { file, experiments, review } = await installing(async () => { throw new Error('첫 빌드 확인 실패'); });
	await writeFile(file, '설치 중');
	const list = await experiments();
	expect(list.status).toBe(503);
	expect(list.headers.has('etag')).toBe(false);
	const status = await review();
	expect(await status.json()).toMatchObject({ state: 'blocked', changes: [] });
	expect(status.headers.has('etag')).toBe(false);
	expect(await readFile(file, 'utf8')).toBe('설치 중');
});
