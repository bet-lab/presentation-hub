/** 편집기 시험마다 공개 예제의 독립 Git·홈과 빌드한 허브를 사용한다. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Page, type Request, type TestInfo } from '@playwright/test';
import { button, test as base } from './library-e2e.ts';
import { sha256 } from './media-add.ts';
import type { DeckJson, SaveOperation } from '../../src/slices/deck-editing/index.ts';
import type { ContentRepo } from './content-repo.ts';
import { putDeck } from './decks.ts';
import type { Hub } from './hub.ts';

const file = 'decks/demo/deck.json';
const api = '/api/decks/demo';
const wait = { timeout: 30_000 };

/** 무대가 실제로 그린 구간의 테마 아래에서만 글과 그림을 찾는다. */
export const stage = (page: Page) => page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert]) .ph-theme');
export { button };
/** 선택 표시와 플레이어가 응답한 구간을 함께 기다린다. */
export async function select(page: Page, id: string) {
	await page.locator('[data-segment-id="' + id + '"]').click();
	await expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', id, wait);
}

/** 새 창의 GET, 원래 창의 PUT과 실제 Git 바이트를 별개로 읽는다. */
class Controls {
	hub?: Hub;
	private readonly puts: Request[] = [];
	private count = 0;

	constructor(readonly page: Page, readonly repo: ContentRepo, readonly info: TestInfo, private readonly start: () => Promise<Hub>) {
		page.on('request', (request) => {
			if (request.method() === 'PUT' && new URL(request.url()).pathname === api) this.puts.push(request);
		});
	}

	/** 두 번째 덱은 같은 장면들에 교차를 명시한 발표 대조군으로 쓴다. */
	async open(prepare?: (deck: DeckJson) => void | Promise<void>, reference?: DeckJson) {
		const { root, git } = this.repo;
		// 이 덱이 쓰는 장면은 모두 허브에 있다. 내용 리포에는 별도 장면 패키지를 두지 않는다.
		await rename(join(root, 'scenes'), join(dirname(root), 'unused-scenes'));
		const deck: DeckJson = JSON.parse(await readFile(join(root, file), 'utf8'));
		await prepare?.(deck);
		await putDeck(root, deck.id, JSON.stringify(deck, null, 2) + '\n');
		if (reference) await putDeck(root, reference.id, JSON.stringify(reference));
		await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
		await git('add', '-A');
		await git('commit', '-qm', '편집 전');
		this.hub = await this.start();
		await this.read(this.page, await git('show', 'HEAD:' + file));
		return deck;
	}

	/** 기존 탭의 메모리나 저장 표시만으로 새 탭의 결과를 판정하지 않는다. */
	private async read(tab: Page, expected: string) {
		const response = tab.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'GET', wait);
		await tab.goto(this.hub?.url + '/decks/demo/edit');
		const got = await response;
		expect(got.status(), this.hub?.output()).toBe(200);
		expect(got.headers().etag).toBe(JSON.stringify(sha256(Buffer.from(expected))));
		await expect(tab.locator('[data-save-status]')).toHaveText('저장됨', wait);
		await expect(tab.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', /.+/, wait);
		await expect(button(tab, '되돌리기')).toBeDisabled();
	}

	/** 취소한 입력은 임시 그림, 대기 중인 연산과 커밋을 남길 수 없다. */
	async unchanged() {
		await expect(button(this.page, '되돌리기')).toBeDisabled();
		await expect(this.page.locator('[data-save-status]')).toHaveAttribute('data-pending', '0');
		expect(this.puts).toHaveLength(this.count);
	}

	/** 한 번 확정할 때마다 연산 이름 하나, PUT 하나, 커밋 하나와 새 탭의 상태를 확인한다. */
	async save(kind: SaveOperation, action: () => Promise<void>, verify: (tab: Page, deck: DeckJson) => Promise<void>) {
		const { page, repo: { root, git } } = this;
		const parent = await git('rev-parse', 'HEAD');
		const saved = page.waitForResponse((r) => new URL(r.url()).pathname === api && r.request().method() === 'PUT', { timeout: 90_000 });
		await action();
		const response = await saved;
		expect(response.status(), this.hub?.output()).toBe(204);
		await expect(page.locator('[data-save-status]')).toHaveText('저장됨', wait);
		expect(this.puts).toHaveLength(++this.count);
		const request = this.puts[this.count - 1];
		expect(request.headers()['x-deck-operations']).toBe(kind);
		expect(await git('rev-parse', 'HEAD^')).toBe(parent);
		const text = await git('show', 'HEAD:' + file);
		expect(request.postData()).toBe(text);
		expect(await readFile(join(root, file), 'utf8')).toBe(text);
		expect(await git('status', '--porcelain')).toBe('');
		await writeFile(this.info.outputPath(this.count + '-' + kind + '.json'), text);
		const tab = await page.context().newPage();
		try {
			await this.read(tab, text);
			await verify(tab, JSON.parse(text));
			await tab.screenshot({ path: this.info.outputPath(this.count + '-' + kind + '.png') });
		} finally {
			await tab.close();
		}
		expect(this.puts).toHaveLength(this.count);
	}

	/** 원래 탭에서 한 번 되돌리고 두 번째 새 탭과 Git에서 전체 원문이 돌아왔는지 본다. */
	async roundTrip(kind: SaveOperation, action: () => Promise<void>, verify: (tab: Page, deck: DeckJson, changed: boolean) => Promise<void>) {
		const prior = await button(this.page, '되돌리기').isEnabled();
		const original = await this.repo.git('show', 'HEAD:' + file);
		await this.save(kind, action, (tab, deck) => verify(tab, deck, true));
		await this.save('undo', () => button(this.page, '되돌리기').click(), (tab, deck) => verify(tab, deck, false));
		expect(await this.repo.git('show', 'HEAD:' + file)).toBe(original);
		if (!prior) await this.unchanged();
	}

	/** 같은 저장소의 발표 주소를 새 문서에서 열고 지정한 정지 자리의 그리기를 기다린다. */
	async present(at: number, id = 'demo') {
		const tab = await this.page.context().newPage();
		await tab.setViewportSize({ width: 1280, height: 720 });
		await tab.goto(this.hub?.url + '/decks/' + id + '/present#s=0123456789abcdef0123456789abcdef&at=' + at);
		await tab.evaluate(() => window.__deck.ready());
		return tab;
	}
}

export const test = base.extend<{ controls: Controls }>({
	controls: async ({ page, library }, use, info) => {
		await use(new Controls(page, library.repo, info, () => library.start()));
	}
});
