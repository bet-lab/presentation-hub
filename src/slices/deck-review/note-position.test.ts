/** 변경 비교에서 그림의 표시를 붙일 때 실제 하단 막대와 작성 칸의 자리를 기준으로 움직인다. */
import { afterEach, expect, it, vi } from 'vitest';
import { revealEntry } from './note-position.client.ts';

function layout() {
	const review = document.createElement('div');
	review.dataset.changes = '';
	const bar = document.createElement('div');
	bar.dataset.changesBar = '';
	bar.style.top = '45px';
	const picture = document.createElement('div');
	picture.dataset.pointPicture = 'now';
	const form = document.createElement('form');
	const field = document.createElement('textarea');
	form.append(field, document.createElement('button'));
	const footer = document.createElement('div');
	footer.dataset.reviewFooter = '';
	review.append(bar, picture, form, footer);
	document.body.append(review);
	const set = (node: HTMLElement, top: number, height: number) => {
		vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, top, 358, height));
	};
	vi.stubGlobal('innerHeight', 844);
	set(picture, 386, 201.4);
	set(form, 749.4, 56);
	set(footer, 779, 65);
	const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
	return { form, field, picture, footer, scroll, set };
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it('390×844에서 두 번째 표시 뒤 남기기가 막대에 26.4px 가리면 8px 여백을 포함해 35px만 보인다', () => {
	const { field, form, scroll, set } = layout();
	revealEntry(field, 'mark');
	expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 35, behavior: 'instant' });
	set(form, 714.4, 56);
	field.focus();
	revealEntry(field, 'input');
	expect(scroll).toHaveBeenCalledTimes(1);
});

it('하단 막대가 없거나 이미 충분히 보이거나 그림과 함께 들어가지 않는 먼 입력란이면 표시를 붙여도 움직이지 않는다', () => {
	const { field, form, footer, picture, scroll, set } = layout();
	set(footer, 0, 0);
	revealEntry(field, 'mark');
	set(footer, 779, 65);
	set(form, 690, 56);
	revealEntry(field, 'mark');
	set(form, 1260, 56);
	revealEntry(field, 'mark');
	set(form, 749.4, 56);
	set(picture, 60, 201.4);
	revealEntry(field, 'mark');
	expect(scroll).not.toHaveBeenCalled();
});

it('입력을 시작한 칸에서만 화면 키보드가 가리는 만큼 올리고 커서를 유지한다', () => {
	const { field, scroll } = layout();
	vi.stubGlobal('visualViewport', { offsetTop: 50, height: 530 });
	revealEntry(field, 'input');
	expect(scroll).not.toHaveBeenCalled();
	field.value = '①을 ②처럼';
	field.focus();
	field.setSelectionRange(2, 2);
	revealEntry(field, 'input');
	expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 234, behavior: 'instant' });
	expect(document.activeElement).toBe(field);
	expect(field.selectionStart).toBe(2);
});
