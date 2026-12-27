/** 장면끼리 견주는 화면. 실험에만 있으므로 예제 내용의 리포에 실험 하나를 더하고 그 리포로 허브를 띄운다. */
import { test as base } from '@playwright/test';
import { cleanAll } from './clean-all.ts';
import { contentRepo } from './content-repo.ts';
import { startHub, type Hub } from './hub.ts';

/** root 는 실험의 워크트리이고 url 은 그 실험의 화면 주소 앞부분(/w/lab)이다. 장면을 더하거나 고칠 때는 root 에 쓴다 */
export type SceneSite = { hub: Hub; root: string; url: string; close(): Promise<void> };

/** prepare 는 허브를 띄우기 전에 실험의 내용을 고치고, copy 는 예제 내용 대신 쓸 내용을 만든다. 실험의 첫 빌드가 끝난 뒤에 돌려준다 */
export async function sceneSite({ prepare, copy }: {
	prepare?: (root: string) => Promise<void>;
	copy?: Parameters<typeof contentRepo>[0];
} = {}): Promise<SceneSite> {
	const repo = await contentRepo(copy);
	let hub: Hub | undefined;
	const close = () => cleanAll([async () => hub?.close(), repo.cleanup]);
	try {
		const root = await repo.addWorktree('lab', 'lab');
		await prepare?.(root);
		hub = await startHub({ content: repo.root });
		const url = hub.url + '/w/lab';
		const response = await fetch(url + '/scenes');
		await response.body?.cancel();
		if (!response.ok) throw new Error(`실험의 장면 화면이 열리지 않는다(응답 ${response.status}): ${hub.output()}`);
		return { hub, root, url, close };
	} catch (error) {
		await close();
		throw error;
	}
}

/** 주소를 /w/lab/… 으로 적으면 시험 파일이 함께 쓰는 실험을 연다. 이 실험의 내용은 고치지 않는다 */
export const test = base.extend<object, { lab: SceneSite }>({
	// eslint-disable-next-line no-empty-pattern -- Playwright 는 쓰지 않는 fixture 자리에도 구조 분해를 요구한다
	lab: [async ({}, use) => {
		const site = await sceneSite();
		await use(site);
		await site.close();
	}, { scope: 'worker', timeout: 150_000 }],
	baseURL: async ({ lab }, use) => { await use(lab.hub.url); }
});
