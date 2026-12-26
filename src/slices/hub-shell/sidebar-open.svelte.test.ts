/** 편집 화면의 펼침이 다른 화면의 펼침과 섞이지 않는지 본다. */
import { describe, expect, it } from 'vitest';
import { editingAt } from './pages.values.ts';
import { createSidebarOpen } from './sidebar-open.svelte.ts';
import { readShellSettings } from './shell-settings.wire.ts';

/** 쿠키를 적는 문서의 대역. 적은 것을 이름마다 마지막 값으로 준다 */
function jar() {
	const written = new Map<string, string>();
	return {
		doc: {
			get cookie() { return ''; },
			set cookie(text: string) {
				const [name, value] = text.split(';')[0].split('=');
				written.set(name, value);
			}
		},
		written
	};
}

/** 사이드바 부품이 하는 일. 값을 바꾼 바로 뒤에 지금 화면의 값을 제 쿠키에 적는다 */
function toggled(sidebar: { current: boolean }, doc: { cookie: string }) {
	sidebar.current = !sidebar.current;
	doc.cookie = `sidebar_state=${sidebar.current}; path=/`;
}

describe('편집 화면의 사이드바', () => {
	it('처음에는 접은 채로 열고, 다른 화면은 쓰던 대로 둔다', () => {
		let editing = false;
		const sidebar = createSidebarOpen(readShellSettings(undefined, undefined, undefined), () => editing);
		expect(sidebar.current).toBe(true);
		editing = true;
		expect(sidebar.current).toBe(false);
		editing = false;
		expect(sidebar.current).toBe(true);
	});

	it('편집 화면에서 펼친 것은 그 화면의 쿠키에만 남아, 다시 열어도 펼쳐져 있고 접어 쓰던 다른 화면은 접힌 채다', async () => {
		const { doc, written } = jar();
		let editing = true;
		const sidebar = createSidebarOpen(readShellSettings('false', undefined, undefined), () => editing, doc);
		toggled(sidebar, doc);
		await Promise.resolve();
		expect(Object.fromEntries(written)).toEqual({ sidebar_state: 'false', sidebar_edit: 'true' });
		editing = false;
		expect(sidebar.current).toBe(false);
		const again = readShellSettings(written.get('sidebar_state'), undefined, written.get('sidebar_edit'));
		expect(again).toMatchObject({ open: false, editOpen: true });
	});

	it('다른 화면에서 접고 펴는 것은 편집 화면의 값을 바꾸지 않는다', async () => {
		const { doc, written } = jar();
		let editing = false;
		const sidebar = createSidebarOpen(readShellSettings('true', undefined, 'true'), () => editing, doc);
		toggled(sidebar, doc);
		await Promise.resolve();
		expect(Object.fromEntries(written)).toEqual({ sidebar_state: 'false' });
		editing = true;
		expect(sidebar.current).toBe(true);
	});
});

it('라이브와 작업 공간의 덱 편집 화면만 편집 화면이다', () => {
	expect(['/(hub)/(live)/decks/[id]/edit', '/(hub)/w/[name]/decks/[id]/edit'].map(editingAt)).toEqual([true, true]);
	for (const id of [null, '/(hub)/(live)/decks', '/(hub)/(live)/decks/[id]/versions', '/(hub)/w/[name]/changes']) {
		expect(editingAt(id), String(id)).toBe(false);
	}
});
