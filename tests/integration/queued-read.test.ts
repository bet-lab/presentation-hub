/** 앞선 쓰기를 기다리는 동안 화면이 닫힌 조회는 실행하지 않는다. 저장은 끊겨도 받은 그대로 끝낸다. */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const origin = 'https://hub.example';
const path = 'write-tests/a.json';
const seed = '{"title":"저장 전"}';
const next = '{"title":"저장 후"}';

async function fixture() {
	const { dir, cleanup } = await tempDir('ph-queued-read-');
	const close = [cleanup];
	onTestFinished(async () => {
		await cleanAll(close.toReversed());
		vi.unstubAllEnvs();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const [hubRoot, contentRoot] = await Promise.all(['hub', 'live'].map(async (name) => {
		const root = join(dir, name);
		const git = gitIn(root);
		await mkdir(join(root, 'write-tests'), { recursive: true });
		await git('init', '-q', '-b', 'main');
		await writeFile(join(root, path), seed);
		await git('add', path);
		await git('commit', '-qm', 'seed');
		return root;
	}));
	const listWorkspaces = vi.fn(async () => ({ workspaces: [] }));
	const unused = async () => { throw new Error('조회가 장면 목록을 읽었습니다.'); };
	const service = createWriteService({ hubRoot, contentRoot }, {
		readCheckout, listWorkspaces, validate: async () => true,
		decks: { ...deckSaveApi(unused, unused), workspaceChanged: vi.fn(), workspaceSaved: vi.fn() }
	}, { testResources: true });
	close.push(service.close);
	expect(await service.ready).toEqual({});
	return { service, git: gitIn(contentRoot), listWorkspaces };
}

/** 저장이나 동기화 회차가 차례를 쥔 동안을 만든다. */
function hold() {
	const { promise, resolve } = Promise.withResolvers<void>();
	return { turn: inWriteQueue(() => promise), release: resolve };
}

/** 요청이 큐에 들어갈 때까지 준비 단계의 약속을 모두 흘려보낸다. */
const queued = () => new Promise((resolve) => setTimeout(resolve, 20));

it('기다리다 끊긴 조회는 차례가 와도 실행하지 않고 남은 조회만 읽는다', async () => {
	const { service, listWorkspaces } = await fixture();
	const front = hold();
	const gone = new AbortController();
	const deck = (signal?: AbortSignal) =>
		service.decks(new Request(origin + '/api/w/none/decks/book', { signal }), { name: 'none', id: 'book' });
	const experiments = (signal?: AbortSignal) =>
		service.browserExperiments(new Request(origin + '/api/experiments', { signal }));
	const left = [deck(gone.signal), deck(gone.signal), experiments(gone.signal)];
	const kept = [deck(), experiments()];
	await queued();
	expect(listWorkspaces).not.toHaveBeenCalled();
	gone.abort();
	front.release();
	await front.turn;
	for (const response of await Promise.all(left)) expect(response.status).toBe(503);
	const [missing, disabled] = await Promise.all(kept);
	expect(missing.status).toBe(404);
	expect(disabled.status).not.toBe(503);
	expect(listWorkspaces).toHaveBeenCalledTimes(1);
});

it('차례를 받은 뒤 끊긴 조회는 끝까지 읽고 뒤의 요청을 막지 않는다', async () => {
	const { service, listWorkspaces } = await fixture();
	const reading = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	listWorkspaces.mockImplementationOnce(async () => {
		reading.resolve();
		await release.promise;
		return { workspaces: [] };
	});
	const gone = new AbortController();
	const deck = (signal?: AbortSignal) =>
		service.decks(new Request(origin + '/api/w/none/decks/book', { signal }), { name: 'none', id: 'book' });
	const first = deck(gone.signal);
	await reading.promise;
	gone.abort();
	const second = deck();
	release.resolve();
	expect((await first).status).toBe(404);
	expect((await second).status).toBe(404);
});

it('기다리다 끊긴 저장은 받은 내용을 끝까지 커밋한다', async () => {
	const { service, git } = await fixture();
	const front = hold();
	const gone = new AbortController();
	const saving = service.testResource(new Request(origin + '/api/hub/write-tests/a', {
		method: 'PUT', body: next, signal: gone.signal,
		headers: { origin, 'content-type': 'application/json', 'if-match': '"' + createHash('sha256').update(seed).digest('hex') + '"' }
	}), 'a');
	await queued();
	gone.abort();
	front.release();
	expect((await saving).status).toBe(204);
	expect(await git('show', 'HEAD:' + path)).toBe(next);
	expect(await git('status', '--porcelain')).toBe('');
});
