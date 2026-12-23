import { expect, type Page } from '@playwright/test';
import { button, loaded } from './library-e2e.ts';

const wait = { timeout: 45_000 };

/** 플레이어가 그 구간을 그렸다고 답할 때까지 기다린다. 처음 여는 창에서는 장면 코드와 매체를 받는 동안을 포함한다. */
export const drawn = (page: Page, id: string | RegExp) =>
	expect(page.locator('[data-editor-stage] iframe')).toHaveAttribute('data-drawn-segment', id, wait);

/** 첫 구간의 선택, 무대가 응답한 위치, 실제로 그린 제목과 속성 칸이 일치해야 한다. */
export async function firstEditorScene(page: Page) {
	const editor = page.locator('[data-deck-editor="demo"]');
	await expect(editor.locator('[data-save-status]')).toHaveText('저장됨', wait);
	await expect(editor.locator('[data-segment-id]')).toHaveCount(4);
	await expect(editor.locator('[data-stop="0"]')).toHaveAttribute('aria-pressed', 'true');
	const frame = editor.locator('[data-editor-stage] iframe');
	await drawn(page, 'board-rules');
	await expect(frame).toHaveAttribute('data-drawn-stop', '0');
	const title = '작은 규칙이 무늬가 되기까지';
	const scene = frame.contentFrame().locator('.ph-stage:not([inert])');
	await expect(scene.getByRole('heading', { name: title })).toBeVisible();
	await expect(editor.getByRole('textbox', { name: '제목', exact: true })).toHaveValue(title);
}

/** 넓은 화면에서는 예제의 아홉 자리가 모두 보인다. 속성 칸의 영상은 메타데이터만 요청한다. */
export async function editorPictures(page: Page) {
	const pictures = page.locator('[data-editor-list] [data-stop] [data-picture] img');
	await expect(pictures).toHaveCount(9, wait);
	await loaded(pictures, 9);
	const clip = page.frameLocator('[data-editor-stage] iframe').locator('.ph-stage:not([inert]) video');
	await expect.poll(() => clip.evaluate((video: HTMLVideoElement) =>
		video.paused && !video.seeking && video.readyState >= video.HAVE_CURRENT_DATA
	), wait).toBe(true);
	await expect.poll(() => page.locator('[data-drop-zone] video').evaluate((video: HTMLVideoElement) =>
		video.paused && video.videoWidth > 0
	), wait).toBe(true);
}

/** 공개 애셋 목록은 실제 그림과 출처가 나온 상태에서 시작한다. */
export async function assetGrid(page: Page) {
	const tile = button(page, '규칙 90의 반복무늬');
	const card = page.getByRole('article').filter({ has: tile });
	await expect(tile).toHaveAttribute('aria-pressed', 'false', wait);
	await expect(card).toContainText('한 칸에서 시작하는 무늬');
	await loaded(card.getByRole('img', { name: '규칙 90의 반복무늬' }));
}
