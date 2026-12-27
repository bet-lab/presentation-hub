/** 장면 화면을 보는 시험 파일이 실험 하나를 함께 쓰게 한다. */
import { test as base } from '@playwright/test';
import { sceneSite, type SceneSite } from './scene-site.ts';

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
