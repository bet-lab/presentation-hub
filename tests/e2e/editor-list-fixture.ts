/** 공개 가능한 덱과 첨부 파일만 넣은 일회용 Git 저장소에서 빌드한 허브를 실행한다. */
import { copyFile, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { webkit } from 'playwright';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.ts';
import { FIXTURE_CONTENT, HUB, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';

export const first: SegmentJson = { id: 'a', scene: 'title', sceneVersion: 1, seed: 11, props: { title: '처음' }, beats: [] };
export const second: SegmentJson = {
	...first, id: 'b', seed: 22, props: { title: '가운데' }, enter: { kind: 'fade' }, notes: '옮겨도 남을 글'
};
export const missing: SegmentJson = {
	...first, id: 'c', scene: 'lost-scene', seed: 33, props: { title: '마지막', items: [1, 2] }
};
export const book: DeckJson = {
	v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [first, second, missing]
};
export const article: DeckJson = {
	...book, id: 'article', title: '글', segments: [{ ...first, id: 'opening', seed: 44, props: { title: '글의 시작' } }]
};
/** 여러 구간을 다루는 덱. 넷째와 다섯째는 한 묶음으로 이어져 있다. */
export const outline: DeckJson = {
	...book, id: 'outline', title: '차례', segments: ['p', 'q', 'r', 's', 't', 'u'].map((id, index) => ({
		...first, id, seed: 50 + index, props: { title: id === 's' || id === 't' ? '이어진 장면' : '구간 ' + (index + 1) },
		...((id === 's' || id === 't') && { part: 'pair' })
	}))
};

export const format = (deck: DeckJson) => JSON.stringify(deck, null, 2) + '\n';
export type Site = { url: string; root: string; git: ReturnType<typeof gitIn> };

/** 덱을 넣기 전에 그때의 파일로 남긴 커밋이다. 글이 null이면 그 파일을 지운다. */
type Past = { at: string; title: string; files: Record<string, string | null> };
/** decks는 더 넣을 덱, files는 내용 폴더에서 시작하는 경로와 글이나 바이트, themes는 시험용 내용에서 가져올 테마, at은 덱을 넣은 커밋의 때다. */
type More = { decks?: DeckJson[]; files?: Record<string, string | Buffer>; themes?: string[]; past?: Past[]; at?: string };
export const test = base.extend<{ more: More; site: Site & { restart(): Promise<void> } }>({
	more: [{}, { option: true }],
	site: async ({ browserName, more }, use) => {
		const { dir, cleanup } = await tempDir('ph-editor-list-');
		try {
			const root = join(dir, 'live');
			await mkdir(root);
			const git = gitIn(root);
			await git('init', '-q', '-b', 'main');
			async function commit(title: string, at?: string) {
				await git('add', '-A');
				await gitIn(root, at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {})('commit', '-qm', title);
			}
			for (const { at, title, files } of more.past ?? []) {
				for (const [file, text] of Object.entries(files)) {
					await mkdir(dirname(join(root, file)), { recursive: true });
					if (text === null) await rm(join(root, file));
					else await writeFile(join(root, file), text);
				}
				await commit(title, at);
			}
			for (const deck of [book, article, outline, ...more.decks ?? []]) {
				const folder = join(root, 'decks', deck.id);
				await mkdir(folder, { recursive: true });
				await writeFile(join(folder, 'deck.json'), format(deck));
			}
			await writeFile(join(root, 'decks/book/notes.txt'), '부록');
			for (const [file, text] of Object.entries(more.files ?? {})) {
				await mkdir(dirname(join(root, file)), { recursive: true });
				await writeFile(join(root, file), text);
			}
			for (const theme of more.themes ?? []) {
				await cp(join(FIXTURE_CONTENT, 'themes', theme), join(root, 'themes', theme), { recursive: true });
			}
			for (const file of ['package.json', 'pnpm-lock.yaml']) {
				await copyFile(join(HUB, 'examples/content', file), join(root, file));
			}
			await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
			await commit('책과 글', more.at);
			const start = (port?: number) => startHub({
				port,
				content: root,
				env: {
					HOME: dir, XDG_CONFIG_HOME: dir, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
					PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())), HUB_CAPTURE_ENGINE: browserName,
					HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true'
				}
			});
			let hub = await start();
			try {
				await use({ url: hub.url, root, git, async restart() {
					const port = Number(new URL(hub.url).port);
					await hub.close();
					hub = await start(port);
				} });
			} finally {
				if (test.info().status !== test.info().expectedStatus) await test.info().attach('hub.log', { body: hub.output() });
				await hub.close();
			}
		} finally {
			await cleanup();
		}
	}
});

export const heading = (page: Page, id: string) => page.locator('[data-segment-id="' + id + '"]');
export const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });

/** 화면의 제목 순서를 구간 id로 읽어 같은 제목의 복제본도 구별한다. */
export async function order(page: Page, segments: SegmentJson[]) {
	await expect.poll(() => page.locator('[data-segment-id]').evaluateAll((rows) =>
		rows.map((row) => row.getAttribute('data-segment-id'))
	)).toEqual(segments.map(({ id }) => id));
}

/** 편집기의 파일 읽기와 쓰기 권한 확인이 모두 끝날 때까지 기다린다. */
export async function open(page: Page, site: Site, deck = book) {
	await page.goto(site.url + '/decks/' + deck.id + '/edit');
	await expect(page.locator('[data-deck-editor="' + deck.id + '"]')).toBeVisible({ timeout: 45_000 });
	await order(page, deck.segments);
	await expect(button(page, '슬라이드 추가')).toBeEnabled();
}

/** 저장 표시만으로 성공으로 보지 않는다. 커밋의 원문과 독립된 새 탭의 구간을 함께 읽는다. */
export async function saved(page: Page, site: Site, deck: DeckJson) {
	await order(page, deck.segments);
	await expect(page.locator('[data-save-status]')).toHaveText('저장됨', { timeout: 90_000 });
	const raw = await site.git('show', 'HEAD:decks/' + deck.id + '/deck.json');
	await test.info().attach(deck.id + '.json', { body: raw, contentType: 'application/json' });
	expect(raw).toBe(format(deck));
	const tab = await page.context().newPage();
	try {
		await open(tab, site, deck);
		await expect(button(tab, '되돌리기')).toBeDisabled();
		for (const segment of deck.segments) {
			await expect(heading(tab, segment.id)).toContainText(String(segment.props.title));
		}
	} finally {
		await tab.close();
		await page.bringToFront();
	}
}

/** 새 탭 확인 뒤 원래 탭에서 단 한 번의 되돌리기로 원문을 회복한다. */
export async function roundTrip(page: Page, site: Site, segments: SegmentJson[], before = book) {
	await saved(page, site, { ...before, segments });
	await page.keyboard.press('ControlOrMeta+z');
	await saved(page, site, before);
	await expect(button(page, '되돌리기')).toBeDisabled();
	await expect(button(page, '다시 실행')).toBeEnabled();
}
