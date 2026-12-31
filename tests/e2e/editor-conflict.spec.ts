/** 버전 고르기와 편집기에서 같은 덱을 두 곳이 저장한다. 실제 412 뒤에 고른 내용과 Git에 남은 원문을 대조한다. */
import { expect, type Page, type Request, type Route } from '@playwright/test';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { tag } from '../helpers/editor-save.ts';
import { format } from './editor-list-fixture.ts';
import { button, deckOf, kept, lines, openEditor, row, SAVED, type Site, slide, take, testWith, used, WAIT } from './take-fixture.ts';

/** 처음에는 원안, 이 탭에서는 그림, 다른 곳에서는 표를 쓴다. */
function versions(id: string, name: string, table = false) {
	return slide(id, name + (table ? ' 표' : ' 원안'), { takes: [
		table ? kept(id + '-a', '원안', name + ' 원안') : used(id + '-a', '원안'),
		kept(id + '-b', '그림', name + ' 그림'),
		table ? used(id + '-c', '표') : kept(id + '-c', '표', name + ' 표')
	] });
}

const test = testWith(() => [
	deckOf('combine', [
		slide('start', '원래 제목', { takes: [used('old', '처음'), kept('new', '요약', '짧은 제목')] }),
		slide('end', '맺는 글')
	]),
	...['pick', 'skip'].map((id) => deckOf(id, [
		versions('map', '지도'), versions('chart', '분포'), slide('here', '내가 고칠 글'), slide('there', '다른 곳에서 고칠 글')
	])),
	...['late', 'noop'].map((id) => deckOf(id, [versions('map', '지도'), slide('end', '맺는 글')])),
	...['same', 'switch', 'reverse', 'reload', 'overwrite'].map((id) => deckOf(id, [
		versions('map', '지도'),
		slide('here', '긴 글', { takes: [used('long', '본문'), kept('short', '요약', '짧은 글')] }),
		slide('end', '맺는 글')
	]))
]);
test.use({ viewport: { width: 1440, height: 900 }, hasTouch: true });
test.setTimeout(180_000);

/** 이 탭의 저장만 세고 붙든다. 다른 쪽의 PUT은 같은 허브에서 먼저 커밋된다. */
function saves(page: Page, site: Site, id: string) {
	const api = site.url + '/api/decks/' + id;
	const puts: Request[] = [];
	const writing = (request: Request) => request.url() === api && request.method() === 'PUT';
	page.on('request', (request) => { if (writing(request)) puts.push(request); });
	const status = page.locator('[data-save-status]');
	const banner = page.locator('[data-save-banner]');
	const open = button(banner, '변경 사항 합치기');
	const dialog = page.getByRole('dialog', { name: '변경 사항 합치기', exact: true });
	const submit = button(dialog, '합쳐서 저장');

	/** 도움말은 충돌을 해결하거나 저장하지 않는다. 두 가지로 닫아도 알림의 같은 단추로 돌아간다. */
	async function help() {
		const count = puts.length;
		const opener = button(banner, '도움말');
		const guide = page.getByRole('dialog', { name: '어떤 변경이 남나요?', exact: true });
		const close = button(guide, '닫기');
		await opener.press('Enter');
		await expect(guide).toBeVisible();
		await expect(guide.locator('dt')).toHaveText(['변경 사항 합치기', '다시 읽기', '덮어쓰기']);
		await expect(guide.locator('dd')).toContainText([
			/한쪽에서만 고친 내용은 그대로 남습니다.*두 버전의 내용은 모두 남습니다/s,
			/미저장 편집을 버리고 최신 저장본을 엽니다.*저장된 덱은 바뀌지 않습니다/s,
			/이 탭의 덱 전체를 저장합니다.*다른 곳에서만 고친 내용은 사라집니다/s
		]);
		await page.keyboard.press('Escape');
		await expect(guide).toBeHidden();
		await expect(opener).toBeFocused();
		// 바깥 판을 다시 읽으면 알림이 새로 그려지므로, 그 순간 떼어 낸 단추를 재지 않게 다시 잰다.
		await expect.poll(() => opener.evaluate((node: HTMLElement) => Math.min(node.offsetWidth, node.offsetHeight))).toBeGreaterThanOrEqual(44);
		const center = (node: Element) => {
			const { top, height } = node.getBoundingClientRect();
			return top + height / 2;
		};
		const title = await banner.locator('strong').evaluate(center);
		expect(Math.abs(title - await opener.locator('svg').evaluate(center))).toBeLessThanOrEqual(2);
		await opener.tap();
		await expect(guide).toBeInViewport({ ratio: 1 });
		expect(await guide.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
		expect(await close.evaluate((node: HTMLElement) => Math.min(node.offsetWidth, node.offsetHeight))).toBeGreaterThanOrEqual(44);
		await close.tap();
		await expect(guide).toBeHidden();
		await expect(opener).toBeFocused();
		await expect(banner).toContainText('다른 곳에서 바뀜');
		await expect(open).toBeEnabled();
		expect(puts).toHaveLength(count);
	}

	/** 확인한 판을 조건으로 보낸 요청이 그사이 바뀐 덱을 덮지 못해야 한다. */
	async function collide(before: DeckJson, outside: DeckJson, edit: () => Promise<void>) {
		const held = Promise.withResolvers<Request>();
		const release = Promise.withResolvers<void>();
		const pause = async (route: Route) => {
			if (writing(route.request())) {
				held.resolve(route.request());
				await release.promise;
			}
			await route.continue();
		};
		await page.route(api, pause);
		try {
			await edit();
			const request = await held.promise;
			expect(request.headers()['if-match']).toBe(tag(before));
			await site.save(outside);
			const rejected = page.waitForResponse((response) => response.request() === request, SAVED);
			release.resolve();
			expect((await rejected).status()).toBe(412);
			await expect(banner).toContainText('다른 곳에서 바뀜', SAVED);
			await expect(status).toHaveText('저장 못 함');
			expect(await site.raw(id)).toBe(format(outside));
			return request;
		} finally {
			release.resolve();
			await page.unroute(api, pause);
		}
	}

	/** 확인 전에는 한 번도 추가로 쓰지 않고, 확인하면 마지막으로 읽은 판 위에 딱 한 번 쓴다. */
	async function confirm(rejected: number, outside: DeckJson, expected: DeckJson) {
		await expect(submit).toBeEnabled();
		expect(puts).toHaveLength(rejected);
		const [response] = await Promise.all([page.waitForResponse((reply) => writing(reply.request()), SAVED), submit.click()]);
		expect(response.request().headers()['if-match']).toBe(tag(outside));
		expect(response.status(), response.ok() ? undefined : await response.text()).toBe(204);
		await expect(dialog).toBeHidden();
		await expect(status).toHaveText('저장됨', SAVED);
		await expect(status).toHaveAttribute('data-pending', '0');
		await expect(banner).toHaveCount(0);
		expect(puts).toHaveLength(rejected + 1);
		expect(response.request().postData()).toBe(format(expected));
		expect(await site.raw(id)).toBe(format(expected));
		return response;
	}
	/** 탭에서 붙든 요청을 그때의 원문과 조건 그대로 시험 서버에 전달한다. */
	async function deliver(request: Request) {
		const result = await fetch(api, {
			method: 'PUT', body: request.postData(),
			headers: { origin: site.url, 'content-type': 'application/json', 'if-match': request.headers()['if-match'] }
		});
		expect(result.status).toBe(204);
	}

	/** 첫 요청은 오류만 먼저 전한다. 재저장 중에 앞 요청이 도착하면 서버가 새 요청을 거절한다. */
	async function race(outside: DeckJson, delayed?: Request) {
		async function send(route: Route) {
			if (!writing(route.request())) return route.continue();
			if (!delayed) return route.fulfill({ status: 503, json: {} });
			await deliver(delayed);
			await route.continue();
		}
		await page.route(api, send);
		try {
			const [reply, read] = await Promise.all([
				page.waitForResponse((r) => writing(r.request()), SAVED),
				page.waitForResponse((r) => r.url() === api && r.request().method() === 'GET', SAVED),
				submit.click()
			]);
			expect(reply.status()).toBe(delayed ? 412 : 503);
			expect(reply.request().headers()['if-match']).toBe(tag(outside));
			expect(await read.text()).toBe(delayed ? delayed.postData() : format(outside));
			await expect(dialog).toBeHidden();
			return reply.request();
		} finally {
			await page.unroute(api, send);
		}
	}

	return { api, status, banner, puts, open, dialog, submit, help, collide, confirm, race, deliver };
}

/** 물러난 버전에 붙은 장면 커밋은 이 허브를 열 때마다 다르다. */
function pinnedAt(request: Request) {
	const deck: DeckJson = request.postDataJSON();
	const old = deck.segments[0].takes?.[0];
	if (!old || old.use || !old.at) throw new Error('바꾸기 전 버전의 장면 커밋이 없습니다.');
	return old.at;
}

test('버전 고르기에서 내 선택과 같은 장 두 버전의 새 글을 함께 남기고, 합치는 동안 또 바뀌면 다시 확인한다', async ({ page, site }) => {
	const base = site.original('combine');
	const outside = deckOf(base.id, [
		slide('start', '고친 첫 제목', { notes: '첫 노트', takes: [
			used('old', '처음'), kept('new', '새 요약', '고친 짧은 제목', { notes: '요약 노트' })
		] }),
		slide('end', '고친 맺는 글')
	]);
	const { puts, open, dialog, submit, help, collide, confirm } = saves(page, site, base.id);
	await page.goto(site.url + '/decks/combine/versions?view=all');
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', WAIT);
	const first = await collide(base, outside, () => button(page, '요약 · 이걸로 쓰기').click());
	const at = pinnedAt(first);
	await help();
	await expect(page.locator('[data-card="new"]')).toContainText('쓰는 중');
	await open.press('Enter');
	await expect(dialog.locator('[data-merge-combined]')).toContainText('새 요약');
	await expect(dialog.locator('[data-merge-choice]')).toHaveCount(0);
	await expect(submit).toBeEnabled();
	await expect(dialog.locator('hr')).toBeHidden();
	await page.keyboard.press('Escape');
	await expect(open).toBeFocused();
	await expect(page.locator('[data-card="new"]')).toContainText('쓰는 중');
	await open.click();
	await expect(submit).toBeEnabled();
	expect(puts).toHaveLength(1);

	const latest = { ...outside, segments: [outside.segments[0], slide('end', '다시 고친 맺는 글')] };
	const combined = slide('start', '고친 짧은 제목', { notes: '요약 노트', takes: [
		kept('old', '처음', '고친 첫 제목', { notes: '첫 노트', at }), used('new', '새 요약')
	] });
	const again = await collide(outside, latest, () => submit.click());
	expect(again.postData()).toBe(format(deckOf(base.id, [combined, outside.segments[1]])));
	await open.click();
	await expect(dialog).toContainText('다시 고친 맺는 글');
	await expect(dialog.locator('[data-merge-choice]')).toHaveCount(0);
	// 저장을 시작하며 쓰기를 잠깐 잠가도, 닫히는 창에서 오류를 읽어 주면 안 된다.
	const alerts = await dialog.evaluateHandle((node) => {
		const seen = new Set<string>();
		const observer = new MutationObserver(() => {
			const alert = node.querySelector('[role="alert"]');
			if (alert) seen.add(alert.textContent);
		});
		observer.observe(node, { childList: true, subtree: true });
		return () => { observer.disconnect(); return [...seen]; };
	});
	await confirm(2, latest, deckOf(base.id, [combined, latest.segments[1]]));
	expect(await alerts.evaluate((finish) => finish())).toEqual([]);
	await alerts.dispose();
	await expect(page.locator('[data-card="new"]')).toContainText('새 요약');
	await expect(page.locator('[data-card="new"]')).toContainText('쓰는 중');
});

test('합친 판의 응답을 잃으면 선택을 돌려주고 뒤늦게 저장이 확인되면 다시 보내지 않고 닫는다', async ({ page, site }) => {
	const base = site.original('late');
	const outside = deckOf(base.id, [versions('map', '지도', true), slide('end', '고친 맺는 글')]);
	const { status, banner, puts, open, dialog, submit, collide, race, deliver } = saves(page, site, base.id);
	await page.goto(site.url + '/decks/late/versions?view=all');
	await expect(status).toHaveText('저장됨', WAIT);
	await collide(base, outside, () => button(page, '그림 · 이걸로 쓰기').click());
	await page.setViewportSize({ width: 320, height: 710 });
	const helpPosition = () => button(banner, '도움말').evaluate((node: HTMLElement) => [node.offsetLeft, node.offsetTop]);
	const position = await helpPosition();
	await open.tap();
	const mine = dialog.getByRole('radio', { name: '내 편집' });
	await mine.check();
	await button(dialog, '취소').click();
	await open.click();
	await expect(mine).not.toBeChecked();
	await expect(submit).toBeDisabled();
	await mine.check();

	const lost = await race(outside);
	const failure = page.locator('[data-sonner-toast]').filter({ hasText: '저장 결과를 확인하지 못했습니다' });
	await expect(button(failure, '다시 시도')).toBeVisible();
	await expect(banner.locator('p')).toHaveText('내 편집을 보존했습니다.');
	expect(await helpPosition()).toEqual(position);
	const aboveRemoval = (node: Element) => {
		const bar = document.querySelector('[data-take-chooser] [data-removal]');
		return !!bar && node.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top;
	};
	await expect.poll(() => failure.evaluate(aboveRemoval)).toBe(true);

	// 닫지 않은 알림은 창을 가리지 않고, 취소하면 다시 쓸 수 있다.
	for (const name of ['도움말', '다시 읽기', '덮어쓰기']) {
		await button(banner, name).tap();
		const modal = page.getByRole('dialog');
		await expect(modal).toBeVisible();
		await expect(failure).toBeHidden();
		await button(modal, name === '도움말' ? '닫기' : '취소').tap();
		await expect(failure).toBeVisible();
	}
	await open.tap();
	await expect(mine).toBeChecked();
	await expect(submit).toBeEnabled();
	await expect(failure).toBeAttached();
	await expect(failure).toBeHidden();
	await expect.poll(() => dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
	for (const target of [mine, button(dialog, '취소'), submit]) {
		await expect(target).toBeInViewport({ ratio: 1 });
		expect(await target.evaluate((node) => {
			const { left, top, width, height } = node.getBoundingClientRect();
			return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
		})).toBe(true);
	}
	expect(puts).toHaveLength(2);

	// 같은 조건과 원문으로 서버 저장을 마친다. 열어 둔 창은 저장 알림을 받고 닫혀야 한다.
	const merged: DeckJson = lost.postDataJSON();
	expect(merged.segments[0].takes?.find((take) => take.use)?.id).toBe('map-b');
	expect(merged.segments[1]).toEqual(outside.segments[1]);
	await deliver(lost);
	await expect(status).toHaveText('저장됨', SAVED);
	await expect(dialog).toBeHidden();
	await expect(status).toBeFocused();
	await expect(banner).toHaveCount(0);
	const recovery = page.locator('[data-sonner-toast]').filter({ hasText: '편집 내용을 확인했습니다.' });
	await expect(recovery).toBeVisible();
	await expect.poll(() => recovery.evaluate(aboveRemoval)).toBe(true);
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect.poll(() => recovery.evaluate(aboveRemoval)).toBe(true);
	expect(puts).toHaveLength(2);
	expect(await site.raw(base.id)).toBe(lost.postData());
});

test('합쳐도 태그가 그대로면 뒤늦게 저장된 앞 요청과 직전 선택을 다시 견준다', async ({ page, site }) => {
	const base = site.original('noop');
	const outside = deckOf(base.id, [versions('map', '지도', true), base.segments[1]]);
	const tab = saves(page, site, base.id);
	await page.goto(site.url + '/decks/noop/versions?view=all');
	await expect(tab.status).toHaveText('저장됨', WAIT);
	await tab.collide(base, outside, () => button(page, '그림 · 이걸로 쓰기').click());
	await page.setViewportSize({ width: 390, height: 844 });
	await tab.open.tap();
	const mine = tab.dialog.getByRole('radio', { name: '내 편집' });
	await mine.check();
	const late = await tab.race(outside);
	const earlier: DeckJson = late.postDataJSON();
	expect(earlier.segments[0].props.title).toBe('지도 그림');

	// 바깥 판을 그대로 확인했으므로 앞 요청의 조건도 아직 유효하다.
	await tab.open.tap();
	await expect(mine).toBeChecked();
	await tab.dialog.getByRole('radio', { name: '다른 곳의 변경' }).check();
	const same = await tab.confirm(2, outside, outside);
	expect(same.headers().etag).toBe(late.headers()['if-match']);
	const selected = page.locator('[data-card="map-c"]');
	await expect(selected).toContainText('쓰는 중');
	const [read] = await Promise.all([
		page.waitForResponse((r) => r.url() === tab.api && r.request().method() === 'GET' && r.headers().etag === tag(earlier), SAVED),
		tab.deliver(late)
	]);
	expect(await read.text()).toBe(late.postData());
	await expect(tab.open).toBeVisible();
	await expect(selected).toContainText('쓰는 중');
	await tab.open.tap();
	await expect(tab.dialog.locator('[data-merge-choice]')).toHaveCount(1);
	await expect(tab.dialog.getByRole('radio', { checked: true })).toHaveCount(0);
	await expect(tab.submit).toBeDisabled();
	await expect(tab.dialog.getByRole('radio', { name: '먼저 저장된 판' })).toBeVisible();
	await expect(tab.dialog.locator('[data-merge-side="theirs"]')).toContainText('지도 그림');
	await expect(tab.dialog.locator('[data-merge-side="mine"]')).toContainText('지도 표');
	await tab.dialog.getByRole('radio', { name: '직전 선택' }).check();
	await tab.confirm(3, earlier, outside);
	await button(page, '되돌리기').click();
	await expect.poll(() => site.raw(base.id), SAVED).toBe(late.postData());
	expect(tab.puts).toHaveLength(5);
});

/** 지도는 서로 다른 버전을 골랐다. 두 번째 장은 이 탭만, 맺는 글은 다른 곳에서만 고쳤다. */
async function delayedMerge(page: Page, site: Site, id: string, first: string) {
	const base = site.original(id);
	const outside = deckOf(id, [versions('map', '지도', true), base.segments[1], slide('end', '고친 맺는 글')]);
	const tab = saves(page, site, id);
	await page.goto(site.url + '/decks/' + id + '/versions?view=all');
	await expect(tab.status).toHaveText('저장됨', WAIT);
	await tab.collide(base, outside, async () => {
		await button(page, '그림 · 이걸로 쓰기').click();
		await button(page, '요약 · 이걸로 쓰기').click();
	});
	await tab.open.click();
	await tab.dialog.getByRole('radio', { name: first }).check();
	const late = await tab.race(outside);
	const merged: DeckJson = late.postDataJSON();
	expect(merged.segments[0].props.title).toBe(first === '내 편집' ? '지도 그림' : '지도 표');
	expect(merged.segments[1].props.title).toBe('짧은 글');
	expect(merged.segments[2]).toEqual(outside.segments[2]);
	return { ...tab, outside, late, merged };
}

for (const [id, first, second] of [
	['same', '다른 곳의 변경', '다른 곳의 변경'],
	['switch', '다른 곳의 변경', '내 편집'],
	['reverse', '내 편집', '다른 곳의 변경']
]) {
	test('앞선 합치기가 먼저 저장됨 · ' + first + ' 선택 뒤 ' + second + ' 재저장', async ({ page, site }) => {
		const tab = await delayedMerge(page, site, id, first);
		await tab.open.click();
		await expect(tab.dialog.getByRole('radio', { name: first })).toBeChecked();
		if (first !== second) await tab.dialog.getByRole('radio', { name: second }).check();
		const retry = await tab.race(tab.outside, tab.late);
		expect(await site.raw(id)).toBe(tab.late.postData());
		expect(tab.puts).toHaveLength(3);
		if (first === second) {
			expect(retry.postData()).toBe(tab.late.postData());
			await expect(tab.status).toHaveText('저장됨');
			await expect(tab.banner).toHaveCount(0);
			await button(page, '되돌리기').click();
			await expect.poll(() => site.raw(id), SAVED).toBe(format(tab.outside));
			expect(tab.puts).toHaveLength(4);
			return;
		}
		const changed: DeckJson = retry.postDataJSON();
		expect(changed.segments[0].props.title).toBe(second === '내 편집' ? '지도 그림' : '지도 표');
		expect(changed.segments.slice(1)).toEqual(tab.merged.segments.slice(1));
		await tab.open.click();
		await expect(tab.dialog.locator('[data-merge-choice]')).toHaveCount(1);
		await expect(tab.submit).toBeDisabled();
		await expect(tab.dialog.getByRole('radio', { name: '먼저 저장된 판' })).not.toBeChecked();
		await tab.dialog.getByRole('radio', { name: '직전 선택' }).check();
		await tab.confirm(3, tab.merged, changed);
	});
}

for (const [id, action] of [['reload', '다시 읽기'], ['overwrite', '덮어쓰기']]) {
	test('앞선 합치기가 먼저 저장됨 · ' + action + ' 확인 창을 닫고 저장 상태로 돌아간다', async ({ page, site }) => {
		const tab = await delayedMerge(page, site, id, '다른 곳의 변경');
		await button(tab.banner, action).click();
		const warning = page.locator('[data-conflict-confirm-dialog]');
		await expect(warning).toBeVisible();
		await tab.deliver(tab.late);
		await expect(tab.status).toHaveText('저장됨', SAVED);
		await expect(warning).toBeHidden();
		await expect(tab.status).toBeFocused();
		await expect(tab.banner).toHaveCount(0);
		expect(tab.puts).toHaveLength(2);
		expect(await site.raw(id)).toBe(tab.late.postData());
	});
}

test('편집기에서 충돌한 두 장만 서로 반대로 고르고 양쪽이 따로 고친 장과 덱 설정은 모두 남긴다', async ({ page, site }) => {
	const base = site.original('pick');
	const { segments: original, ...settings } = base;
	const outside = { ...settings, pageFrame: true, segments: [
		versions('map', '지도', true), versions('chart', '분포', true), original[2], slide('there', '다른 곳의 맺음말')
	] };
	const { puts, open, dialog, submit, help, collide, confirm } = saves(page, site, base.id);
	await openEditor(page, site.url, 'pick?segment=map');
	const first = await collide(base, outside, async () => {
		for (const id of ['map', 'chart']) {
			await page.locator('[data-segment-id="' + id + '"]').click();
			await take(page, id + '-b').click();
			await button(page, '이걸로 쓰기').click();
			await expect(take(page, id + '-b')).toContainText('쓰는 중');
		}
		await page.locator('[data-segment-id="here"]').click();
		const title = page.getByRole('textbox', { name: '제목', exact: true });
		await title.fill('내 머리말');
		await title.press('Enter');
		await expect(row(page, 'here')).toContainText('내 머리말');
		await page.getByRole('radio', { name: '덱 설정' }).click();
		const field = page.getByRole('textbox', { name: '덱 제목' });
		await field.fill('내 발표');
		await field.press('Enter');
		await expect(page.getByRole('heading', { name: '내 발표', exact: true })).toBeVisible();
	});
	await open.click();
	const map = dialog.locator('[data-merge-choice="0"]');
	const chart = dialog.locator('[data-merge-choice="1"]');
	const mine = map.getByRole('radio', { name: '내 편집' });
	const theirs = chart.getByRole('radio', { name: '다른 곳의 변경' });
	await expect(dialog.locator('[data-merge-choice]')).toHaveCount(2);
	await expect(submit).toBeDisabled();
	for (const [choice, title] of [[map, '지도'], [chart, '분포']] as const) {
		for (const [side, version] of [['mine', '그림'], ['theirs', '표']] as const) {
			const label = choice.locator('[data-merge-side="' + side + '"]');
			await expect(label).toContainText(title + ' ' + version);
			await label.scrollIntoViewIfNeeded();
			await expect.poll(() => lines(label.locator('iframe')), WAIT).toEqual([title + ' ' + version]);
		}
	}
	await mine.check();
	await expect(submit).toBeDisabled();
	await theirs.check();
	await expect(submit).toBeEnabled();
	expect(puts).toHaveLength(1);

	// 확인 전 바깥 판이 바뀌면 이전 선택으로 저장할 수 없다.
	const latest = { ...outside, segments: [...outside.segments.slice(0, 3), slide('there', '최신 맺음말')] };
	await site.save(latest);
	await expect(dialog).toContainText('덱이 또 바뀌었습니다', SAVED);
	await expect(submit).toBeDisabled();
	await button(dialog, '취소').click();
	await expect(open).toBeFocused();
	await page.setViewportSize({ width: 390, height: 844 });
	await help();
	await expect(row(page, 'map')).toContainText('지도 그림');
	await expect(row(page, 'chart')).toContainText('분포 그림');
	await expect(row(page, 'here')).toContainText('내 머리말');
	await page.setViewportSize({ width: 390, height: 620 });
	await open.click();
	await expect(dialog).toContainText('최신 맺음말');
	await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0);
	await expect(submit).toBeDisabled();
	await expect(dialog).toBeInViewport({ ratio: 1 });
	expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
	// 화면에 들어온 쪽만 그린다. 테두리를 제외한 실제 그림이 덱의 가로세로 비율을 지켜야 한다.
	const side = map.locator('[data-merge-side="mine"]');
	await side.scrollIntoViewIfNeeded();
	const preview = side.locator('iframe[data-drawn-segment="map"]');
	await expect(preview).toBeVisible(WAIT);
	await expect(preview).toBeInViewport();
	expect(await preview.evaluate((node, { w, h }) => {
		const { width, height } = node.getBoundingClientRect();
		return Math.abs(width - height * w / h);
	}, base.canvas)).toBeLessThanOrEqual(0.5);
	// 짧은 화면에서는 본문만 스크롤되고 저장 단추 위의 선은 계속 보인다.
	expect(await map.evaluate((node) => {
		for (let box = node.parentElement; box && box.role !== 'dialog'; box = box.parentElement) {
			if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) return true;
		}
		return false;
	})).toBe(true);
	await expect(dialog.locator('hr')).toBeInViewport();
	await mine.check();
	await expect(submit).toBeDisabled();
	await theirs.check();
	await expect(dialog.locator('hr')).toBeInViewport();
	await expect(mine).toBeChecked();
	await expect(theirs).toBeChecked();
	await confirm(1, latest, { ...latest, title: '내 발표', segments: [
		slide('map', '지도 그림', { takes: [
			kept('map-a', '원안', '지도 원안'), used('map-b', '그림'), kept('map-c', '표', '지도 표', { at: pinnedAt(first) })
		] }),
		latest.segments[1], slide('here', '내 머리말'), latest.segments[3]
	] });
});

test('다른 장이 충돌해도 제외한 장의 바깥 제목까지 합쳐 저장한다', async ({ page, site }) => {
	const base = site.original('skip');
	const outside = { ...base, segments: [...base.segments.slice(0, 2), slide('here', '바깥 제목'), slide('there', '바깥 맺음말')] };
	const { open, dialog, collide, confirm } = saves(page, site, base.id);
	await openEditor(page, site.url, 'skip?segment=here');
	await collide(base, outside, async () => {
		await row(page, 'here').locator('.more').click();
		await page.getByRole('menuitem', { name: '발표·내보내기에서 제외' }).click();
		await page.locator('[data-segment-id="there"]').click();
		const title = page.getByRole('textbox', { name: '제목', exact: true });
		await title.fill('내 맺음말');
		await title.press('Enter');
		await expect(row(page, 'there')).toContainText('내 맺음말');
	});
	await open.click();
	const choice = dialog.locator('[data-merge-choice]');
	await expect(choice).toHaveCount(1);
	await expect(choice).toContainText('내 맺음말');
	await choice.getByRole('radio', { name: '내 편집' }).check();
	await confirm(1, outside, { ...base, segments: [
		...base.segments.slice(0, 2), { ...outside.segments[2], skip: true }, slide('there', '내 맺음말')
	] });
});
