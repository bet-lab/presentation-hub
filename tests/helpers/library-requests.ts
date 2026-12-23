/** 참고 요청 시험의 쓰기 경계. 공개 예제를 복사한 Git과 그 허브가 내준 실험만 쓴다. */
import { execFile } from 'node:child_process';
import { cp, readFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { HUB } from './build.ts';
import { gitIn } from './content-repo.ts';
import { button, tabTo, test } from './library-e2e.ts';
import { deviceMedia } from './media-add.ts';
import { WAIT } from './theme-e2e.ts';

type Target = { item: string; piece?: string } | { theme: string } | { set: string };
/** 라이브 저장 하나마다 허브가 바뀐 판을 빌드하고 모든 장면을 그려 본 뒤에 답한다. */
const SAVE = 90_000;

/** CLI와 허브가 같은 임시 홈을 사용하도록 자식 프로세스에만 지정한다. */
export async function cli(url: string, root: string, ...args: string[]) {
	const home = dirname(root);
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' };
	delete env.ORIGIN;
	const { stdout } = await promisify(execFile)(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args],
		{ cwd: root, env });
	return stdout;
}

/** 파일용 사본을 보관했다가 실제 확인 토큰과 커밋으로 복원하면 허브가 편집권을 갖는다. */
export async function restore(url: string, root: string, name: string) {
	await cp(join(root, 'media/objects'), join(deviceMedia(root), 'objects'), { recursive: true });
	const command = (...args: string[]) => cli(url, root, ...args);
	const work = /^작업 사본 (.+)$/m.exec(await command('try', name))?.[1];
	if (work !== root + '.workspaces/' + name) throw new Error('시험 리포에 작업 사본이 없습니다.');
	const token = /--confirm ([a-f0-9]{64})/.exec(await command('drop', name, '--preview'))?.[1];
	if (!token) throw new Error('실험 보관 확인 값이 없습니다.');
	const ref = /restore (refs\/hub\/trash\/\S+) ([a-f0-9]+)/.exec(await command('drop', name, '--confirm', token));
	if (!ref) throw new Error('보관한 실험의 커밋이 없습니다.');
	await command('restore', ref[1], ref[2]);
	return work;
}

/** 실제 POST, 그 뒤의 단일 커밋, 파일 원문과 새 탭의 주소를 각각 확인한다. */
export async function saveRequest(page: Page, root: string, target: Target, text: string, workspace?: string) {
	const git = gitIn(root);
	const before = await git('rev-parse', 'HEAD');
	const url = new URL(page.url());
	const prefix = workspace ? '/w/' + workspace : '';
	const endpoint = url.origin + '/api' + prefix + '/requests';
	const submit = button(page, '요청 남기기');
	await tabTo(page, submit, 4);
	const posted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url() === endpoint, { timeout: SAVE });
	await page.keyboard.press('Enter');
	const response = await posted;
	expect(response.status(), await response.text()).toBe(201);
	expect(response.request().postDataJSON()).toEqual({ deck: null, target, text });
	const saved = await response.json();
	expect(saved).toEqual({ id: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/), at: expect.any(String), target, text, status: 'open' });
	const id: string = saved.id;
	const file = 'library/requests/' + id + '.json';
	expect(await git('show', '-s', '--format=%P', 'HEAD')).toBe(before);
	expect((await git('diff', '--name-status', 'HEAD^', 'HEAD')).trim()).toBe('A\t' + file);
	const raw = await git('show', 'HEAD:' + file);
	expect(JSON.parse(raw)).toEqual(saved);
	expect(await readFile(join(root, file), 'utf8')).toBe(raw);
	expect(await git('status', '--porcelain')).toBe('');
	const row = page.locator('#request-' + id);
	await expect(row).toContainText(text, { timeout: WAIT });
	const link = row.getByRole('link', { name: '새 탭에서 보기' });
	const address = new URL(await link.evaluate((a) => a.getAttribute('href') ?? ''), url);
	expect(address.origin + address.pathname).toBe(url.origin + url.pathname);
	expect(Object.fromEntries(address.searchParams)).toEqual({ ...target, request: id });
	await test.info().attach('request-' + id, {
		contentType: 'application/json',
		body: JSON.stringify({ before: before.trim(), after: (await git('rev-parse', 'HEAD')).trim(), file, raw, workspace })
	});
	return { id, row, link, file };
}
