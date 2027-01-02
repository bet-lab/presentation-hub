/** 참고 화면의 공개 예제 좌표와 별도 Git에서만 쓰기를 여는 시험 환경. */
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { webkit } from 'playwright';
import { cleanAll } from './clean-all.ts';
import { contentRepo, type ContentRepo } from './content-repo.ts';
import { startHub, type Hub } from './hub.ts';

export const DECK = 'deck-cellular-automata';
export const SITE = 'site-cellular-patterns';
export const SET = 'reading-patterns';
export const FOURTH = `/library?set=${SET}&item=${DECK}&piece=page-4`;
export const TITLE = '한 칸에서 시작하는 무늬';

/** 타일의 글과 판정은 바뀔 수 있으므로 파일 id로 찾는다. */
export const tile = (page: Page, id: string) => page.locator(`button[data-entry="${id}"]`);
/** 같은 이름의 거르개와 판정 단추를 구별한다. */
export const judgment = (page: Page) => page.getByRole('region', { name: '평가', exact: true });
/** 쪽·그림과 복사 단추가 함께 있는 오른쪽 패널의 본문이다. */
export const detail = (page: Page) => page.getByRole('region', { name: '크게 보기', exact: true });
/** 판정과 취향 진술에 같은 이름을 쓰는 단추는 영역 안에서 찾는다. */
export const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true });

/** 그림 자리가 보이는 것과 해독에 성공한 것을 구분한다. */
export async function loaded(image: Locator, count = 1) {
	await expect(image).toHaveCount(count, { timeout: 45_000 });
	await expect.poll(() => image.evaluateAll((nodes) =>
		nodes.filter((node) => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0).length
	), { timeout: 45_000 }).toBe(count);
}

/** 여러 사례에서 읽기 전용이라는 안내와 실제로 닫힌 입력을 함께 확인한다. */
export async function readOnly(page: Page) {
	await expect(page.getByRole('complementary', { name: TITLE })).toContainText('읽기 전용', { timeout: 45_000 });
	const mark = judgment(page);
	await expect(mark.getByRole('textbox', { name: '메모' })).toBeDisabled();
	for (const label of ['즐겨찾기', '좋아요', '싫어요', '평가 저장']) await expect(button(mark, label)).toBeDisabled();
	const guess = page.getByRole('article', { name: /차트에서 먼저/ });
	for (const label of ['확인', '거절', '수정']) await expect(button(guess, label)).toBeDisabled();
}

/** 실물 클립보드는 기기 전체가 공유한다. 브라우저가 운영체제에 넘기는 문자열만 문서 안에서 받는다. */
export async function clipboard(page: Page) {
	const calls: string[] = [];
	await page.exposeFunction('recordCopy', (text: string) => { calls.push(text); });
	await page.addInitScript(() => {
		Object.defineProperty(navigator.clipboard, 'writeText', { value: Reflect.get(window, 'recordCopy') });
	});
	return calls;
}

/**
 * 초점을 다음(backward 면 앞) 요소로 옮기는 키.
 * Safari(WebKit)는 기본 설정에서 Tab 이 링크를 건너뛰고 Option+Tab 이 링크까지 돈다. 키보드만 쓰는 Safari 사용자가 누르는 키를 누른다
 */
export const tabKey = (page: Page, backward = false): string =>
	`${page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+' : ''}${backward ? 'Shift+' : ''}Tab`;

/** 정해진 횟수 안에 Tab 또는 Shift+Tab으로 초점을 옮긴다. */
export async function tabTo(page: Page, target: Locator, limit = 60, backward = false) {
	await expect(target).toBeVisible({ timeout: 45_000 });
	for (let i = 0; i < limit; i++) {
		await page.keyboard.press(tabKey(page, backward));
		if (await target.evaluate((el) => el === document.activeElement)) return;
	}
	await expect(target).toBeFocused();
}

/** 허브가 맡는 실험을 만들고 그 화면 주소의 앞부분과 작업 사본의 경로를 돌려준다. 손으로 더한 워크트리와 달리 화면에서 저장할 수 있다 */
export async function experiment(hub: Hub, repo: ContentRepo, name: string) {
	const api = hub.url + '/api/experiments';
	const { base }: { base: string } = await (await fetch(api)).json();
	const made = await fetch(api, {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' },
		body: JSON.stringify({ action: 'create', name, base })
	});
	if (!made.ok) throw new Error('실험을 만들지 못했다: ' + made.status + ' ' + await made.text());
	return { url: hub.url + '/w/' + name, root: join(repo.root + '.workspaces', name) };
}

type LibrarySite = {
	repo: ContentRepo;
	start(content?: string, nodeArgs?: string[], bake?: boolean): Promise<Hub>;
};

/** 시험마다 예제를 독립된 main에 커밋한다. 사용자 홈, 전역 훅과 동기화는 쓰지 않는다. 최종본을 만드는 시험만 자동 굽기를 켠다. */
export const test = base.extend<{ library: LibrarySite }>({
	library: async ({ browserName }, use, info) => {
		const repo = await contentRepo();
		const home = dirname(repo.root);
		const servers: Hub[] = [];
		const origin = process.env.ORIGIN;
		delete process.env.ORIGIN;
		try {
			await use({
				repo,
				async start(content = repo.root, nodeArgs, bake = false) {
					const hub = await startHub({ content, nodeArgs, env: {
						HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
						PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())), HUB_CAPTURE_ENGINE: browserName,
						HUB_TEST_SKIP_BAKE: bake ? '' : '1', HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true'
					} });
					servers.push(hub);
					return hub;
				}
			});
		} finally {
			if (origin !== undefined) process.env.ORIGIN = origin;
			await cleanAll([
				...servers.map((hub) => hub.close),
				...servers.map((hub, i) => () => info.attach('library-hub-' + i, { body: hub.output(), contentType: 'text/plain' })),
				repo.cleanup
			]);
		}
	}
});
