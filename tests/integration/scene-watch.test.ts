import { realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { normalizePath, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 장면 폴더에 둔 작은 모듈. 내용을 바꿔 쓰며 개발 서버가 무엇을 내주는지 본다.
const PROBE = 'watch-probe.ts';
const body = (v: string) => `export const v = '${v}';\n`;

let fixture: FixtureContent | undefined;
let probe: string | undefined;
let hub: Hub | undefined;

beforeAll(async () => {
	fixture = await copyFixtureContent();
	// 내용 폴더는 실제 내용 리포일 수 있다(HUB_TEST_CONTENT). 같은 이름의 파일이 있으면 덮지 않고 실패한다.
	// 만든 뒤에만 probe 에 적어, afterAll 이 남의 파일을 지우지 않게 한다.
	const file = join(fixture.dir, 'scenes', 'sample-card', PROBE);
	await writeFile(file, body('first-A'), { flag: 'wx' });
	probe = file;
	hub = await startHub({ content: fixture.dir });
});

afterAll(async () => {
	try {
		await hub?.close();
	} finally {
		if (probe) await rm(probe, { force: true });
		await fixture?.cleanup();
	}
});

// 감시자가 그 파일의 폴더를 보기 시작했는지
function watching(server: ViteDevServer, file: string): boolean {
	return Object.values(server.watcher.getWatched()).some((names) => names.includes(basename(file)));
}

// 감시자가 그 파일의 change 를 다음에 알릴 때
function nextChange(server: ViteDevServer, file: string): Promise<void> {
	return new Promise((resolve) => {
		const on = (changed: string) => {
			if (basename(changed) !== basename(file)) return;
			server.watcher.off('change', on);
			resolve();
		};
		server.watcher.on('change', on);
	});
}

it('reports and serves the last write when a scene file is written twice in quick succession', async () => {
	const server = hub!.server;
	const url = `/@fs${normalizePath(await realpath(probe!))}`;
	const served = async () => (await server.transformRequest(url))?.code ?? '';

	expect(await served()).toContain('first-A');
	await expect.poll(() => watching(server, probe!)).toBe(true);

	// 첫 change 가 알려진 바로 뒤(편집기가 저장한 뒤 곧바로 서식을 맞춰 다시 쓰는 때)에 다시 쓴다.
	const first = nextChange(server, probe!);
	await writeFile(probe!, body('second-B'));
	await first;
	let reported = false;
	void nextChange(server, probe!).then(() => (reported = true));
	await writeFile(probe!, body('third-C'));

	// 나중 쓰기도 change 로 알려져야 모듈이 다시 읽힌다. 알리지 않으면 앞 쓰기를 읽은 결과가 그대로 남는다.
	await expect.poll(() => reported, { timeout: 3_000 }).toBe(true);
	await expect.poll(served, { timeout: 5_000 }).toContain('third-C');
});
