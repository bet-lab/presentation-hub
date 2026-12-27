/** adapter-node의 실제 요청 URL 재구성을 통과한다. 다른 호스트의 요청도 전송은 격리한 루프백 서버에만 한다. */
import { request } from 'node:http';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const path = '/api/hub/write-review';

it('확인하지 않은 전역 훅은 관리자 조치 방법만 알리고 HTTP 응답과 로그에서 경로와 진단값을 숨긴다', async () => {
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const home = dirname(repo.root);
		const config = join(home, '.gitconfig');
		const original = '[core]\n\thooksPath = ~/private-hook-location\n';
		await writeFile(config, original, { flag: 'wx' });
		hub = await startHub({
			content: repo.root,
			env: { HOME: home, XDG_CONFIG_HOME: home, HUB_WRITER_HOOK_PROOF: 'not-a-valid-proof' }
		});
		const response = await fetch(hub.url + path);
		const message = '전역 core.hooksPath의 pre-commit 전달을 확인하지 못했습니다. 관리자가 훅과 의존 파일을 검토하고 전달 진단 후 서버를 다시 시작해 주세요.';
		expect(await response.json()).toEqual({ state: 'disabled', message, changes: [] });
		const post = await fetch(hub.url + path, {
			method: 'POST',
			headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': '"' + '0'.repeat(64) + '"' },
			body: '{"action":"discard"}'
		});
		expect(post.status).toBe(403);
		expect(await post.json()).toEqual({ message });
		expect(hub.output()).toContain('[content-landing] read-only: core.hooksPath');
		expect(hub.output()).not.toMatch(/private-hook-location|not-a-valid-proof/);
		expect(await readFile(config, 'utf8')).toBe(original);
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});

/** TLS를 종료한 프록시가 넘기는 Host와 브라우저의 Origin을 독립적으로 정한다. */
function post(url: string, host: string, origin: string, tag: string): Promise<number | undefined> {
	return new Promise((resolve, reject) => {
		const req = request(url + path, {
			method: 'POST',
			headers: {
				host, origin, 'if-match': tag, 'content-type': 'application/json',
				'x-forwarded-host': 'other.example', 'x-forwarded-proto': 'http',
				forwarded: 'host=other.example;proto=http', 'tailscale-user-login': 'someone@example.com'
			}
		}, (res) => {
			res.once('error', reject);
			res.once('end', () => resolve(res.statusCode));
			res.resume();
		});
		req.once('error', reject);
		req.end('{"action":"discard"}');
	});
}

it('운영 모드에서는 시험 자원을 닫고 실제 로컬 HTTP와 프록시의 같은 HTTPS 출처에만 변경을 허용한다', async () => {
	const repo = await contentRepo();
	let hub: Hub | undefined;
	try {
		const home = dirname(repo.root);
		// 운영 모드에서도 시험이 굽기 작업을 만들지 않도록 덱은 리포에만 보관한다.
		await rename(join(repo.root, 'decks'), join(repo.root, 'inactive'));
		await repo.git('add', '--all');
		await repo.git('commit', '-qm', '덱 목록 비우기');
		hub = await startHub({
			content: repo.root,
			env: { HOME: home, XDG_CONFIG_HOME: home, NODE_ENV: 'production', HUB_TEST_WRITE_RESOURCES: '1' }
		});
		const resource = hub.url + '/api/hub/test-write-resources/one';
		expect((await fetch(resource)).status).toBe(404);
		expect((await fetch(resource, { method: 'PUT', headers: { 'content-type': 'application/json', origin: hub.url }, body: '{}' })).status).toBe(404);
		const pkg = join(repo.root, 'package.json');
		const original = await readFile(pkg, 'utf8');
		const remote = 'hub.example.ts.net:8443';
		for (const [host, origin] of [[new URL(hub.url).host, hub.url], [remote, 'https://' + remote]]) {
			await writeFile(pkg, original + ' ');
			const snapshot = await fetch(hub.url + path);
			const tag = snapshot.headers.get('etag');
			expect(await snapshot.json()).toMatchObject({ state: 'changed' });
			if (!tag) throw new Error('검토 태그가 필요합니다.');
			for (const other of ['http://other.example', 'https://other.example', 'http://' + remote, 'https://hub.example.ts.net']) {
				expect(await post(hub.url, host, other, tag)).toBe(403);
			}
			expect(await readFile(pkg, 'utf8')).toBe(original + ' ');
			expect(await post(hub.url, host, origin, tag)).toBe(204);
			expect(await readFile(pkg, 'utf8')).toBe(original);
		}
	} finally {
		await cleanAll([async () => { await hub?.close(); }, repo.cleanup]);
	}
});
