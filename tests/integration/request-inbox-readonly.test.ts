/** Git 이력은 읽되 요청함을 보려고 읽기 전용 저장소에 키를 만들지 않는다. */
import { existsSync } from 'node:fs';
import { chmod, rename, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { requestApi } from '../../src/apps/requests.server.ts';
import { edited } from '../../src/platform/editor.server.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { fixture } from './deck-save-fixture.ts';

const origin = 'http://127.0.0.1:3679';
const headers = {
	origin, 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.7',
	'tailscale-user-name': 'Reader', 'tailscale-user-login': 'reader@example.invalid'
};

/** 실제 등록 커밋이 있는 저장소를 열고, 같은 폴더를 쓰기가 꺼진 상태로도 다시 연다. */
async function registered(mode = 0o755, author: HeadersInit = headers) {
	const repo = await fixture();
	const common = join(repo.root, '.git');
	const key = join(common, 'hub-editor.key');
	await chmod(common, mode);
	async function open() {
		const writes = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
			readCheckout, listWorkspaces, validate: async () => true,
			requests: { ...requestApi(HUB), changed() {}, workspaceChanged() {}, workspaceListChanged() {} }
		}, { testResources: false, localOrigin: origin });
		repo.close.push(writes.close);
		await writes.ready;
		async function list(name?: string, search = '?inbox=1', who: HeadersInit = headers) {
			const response = await writes.requests(new Request(origin + '/api/requests' + search, { headers: who }), { name });
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.requests).toHaveLength(1);
			return body;
		}
		return { writes, list };
	}
	const { writes, list } = await open();
	const request = new Request(origin + '/api/requests', {
		method: 'POST', headers: author, body: JSON.stringify({ deck: 'book', text: '확인해 주세요.', target: { segment: 'a' } })
	});
	expect((await edited(request, () => writes.requests(request, {}))).status).toBe(201);
	const { viewer } = await list(undefined, '?inbox=1', author);
	return { ...repo, key, viewer, open, list, writes };
}

it('그룹에 쓰기가 열린 .git에서도 실제 등록한 계정과 수동 작업 사본의 요청자가 같다', async () => {
	const { dir, git, key, list, viewer } = await registered(0o775);
	expect(viewer).toMatchObject({ name: 'Reader' });
	expect((await stat(key)).mode & 0o777).toBe(0o600);
	await git('worktree', 'add', '-q', '-b', 'manual', join(dir, 'manual'));
	const normal = await list('manual', '');
	expect(normal).not.toHaveProperty('viewer');
	expect(normal.requests[0]).not.toHaveProperty('requester');
	const body = await list('manual');
	expect(body).toMatchObject({ writable: false, viewer, requests: [{ requester: viewer }] });
	await rename(key, join(dir, 'kept'));
	expect(await list('manual')).toMatchObject({ writable: false, viewer: null, requests: [{ requester: viewer }] });
	expect(existsSync(key)).toBe(false);
});

it('읽기 전용 라이브는 기존 키로만 접속자를 확인하며, 키를 쓸 수 없어도 등록한 사람은 보인다', async () => {
	const { dir, git, writes, open, key, viewer } = await registered();
	expect(viewer).toMatchObject({ name: 'Reader' });
	await writes.close();
	await git('switch', '-qc', 'read-only');
	const { list } = await open();
	expect(await list()).toMatchObject({ writable: false, viewer, requests: [{ requester: viewer }] });
	await chmod(key, 0o644);
	expect(await list()).toMatchObject({ writable: false, viewer: null, requests: [{ requester: viewer }] });
	await rename(key, join(dir, 'kept'));
	expect(await list()).toMatchObject({ writable: false, viewer: null, requests: [{ requester: viewer }] });
	expect(existsSync(key)).toBe(false);
});

it('수동 사본은 그 사본에 없는 등록을 라이브에서 빌리지 않고, 조회만으로 첫 키를 만들지 않는다', async () => {
	const local = { origin, 'content-type': 'application/json' };
	const { dir, git, key, list, initial, root, writes, open } = await registered(0o775, local);
	const work = join(dir, 'manual');
	await git('worktree', 'add', '-q', '--detach', work, initial);
	await gitIn(work)('restore', '--source=main', '--worktree', '--', 'decks/book/requests');
	expect(await list('manual')).toMatchObject({ writable: false, viewer: null, requests: [{ requester: null }] });
	expect(existsSync(key)).toBe(false);
	await writes.close();
	await git('switch', '--detach');
	const readonly = await open();
	expect(await readonly.list()).toMatchObject({ writable: false, viewer: null, requests: [{ requester: { id: 'local' } }] });
	expect(existsSync(key)).toBe(false);
	const moved = join(dir, 'moved');
	await rename(join(root, '.git'), moved);
	await symlink(moved, join(root, '.git'));
	expect(await readonly.list()).toMatchObject({ writable: false, viewer: null, requests: [{ requester: null }] });
	expect(existsSync(key)).toBe(false);
});
