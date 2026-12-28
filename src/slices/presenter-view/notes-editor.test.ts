import { expect, it, vi } from 'vitest';
import type { NoteWriter } from './notes-store.client.ts';
import { openView } from './view-harness.client.ts';

function editor(save: NoteWriter['save'] = async () => null) {
	const writer: NoteWriter = {
		start: (ready) => { ready(true); return () => {}; },
		save, matches: () => false
	};
	const v = openView({ writer });
	const edit = v.q<HTMLButtonElement>('.ph-note-edit');
	const submit = () => v.q<HTMLButtonElement>('.ph-note-save');
	const areas = () => [...v.root.querySelectorAll('textarea')];
	const change = (text: string, index = 0) => {
		const area = areas()[index];
		if (!area) throw new Error('노트 입력칸이 없다');
		area.value = text;
		area.dispatchEvent(new Event('input', { bubbles: true }));
		return area;
	};
	return { ...v, edit, submit, areas, change };
}

it('도착 화면과 빈 구간에는 슬라이드 노트만 있고, 편집을 취소하면 기존 글로 돌아온다', () => {
	const save = vi.fn(async () => null);
	const v = editor(save);
	expect(v.edit.hidden).toBe(true);
	v.state({ at: 3 });
	v.edit.click();
	expect(v.areas()).toHaveLength(1);
	expect(v.submit().disabled).toBe(true);
	const area = v.change('한 줄\n두 줄');
	expect(v.submit().disabled).toBe(false);
	const close = new Event('beforeunload', { cancelable: true });
	window.dispatchEvent(close);
	expect(close.defaultPrevented).toBe(true);
	area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	expect(v.areas()).toHaveLength(0);
	expect(save).not.toHaveBeenCalled();
	expect(v.text('.ph-presenter-notes-body')).toContain('노트가 없습니다');
	v.state({ at: 0 });
	v.edit.click();
	expect(v.areas()).toHaveLength(1);
	expect(v.areas()[0]?.value).toContain('첫 문단');
});

it('조합 중인 Escape·Ctrl+Enter와 편집 키는 초안에만 닿고 발표로 가지 않는다', () => {
	const save = vi.fn(async () => null);
	const v = editor(save);
	v.state({ at: 1 });
	v.edit.click();
	const area = v.change('안녕하세요');
	for (const code of ['ArrowDown', 'ArrowRight', 'Enter', 'Space', 'Home', 'PageUp', 'Digit2', 'KeyW', 'KeyB', 'Period', 'KeyO', 'Equal', 'Minus']) {
		const key = new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true });
		expect(area.dispatchEvent(key)).toBe(true);
	}
	for (const key of ['Escape', 'Enter']) {
		area.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, ctrlKey: key === 'Enter', bubbles: true }));
	}
	expect(v.sent).toEqual([]);
	expect(v.areas()[0]).toBe(area);
	expect(save).not.toHaveBeenCalled();
});

it('저장 중 다른 자리로 가도 초안과 대상을 고정한다. 성공하면 공통 노트와 그 장면의 글만 바꾼다', async () => {
	const pending = Promise.withResolvers<string | null>();
	const save = vi.fn<NoteWriter['save']>(() => pending.promise);
	const v = editor(save);
	v.state({ at: 1 });
	v.edit.click();
	const area = v.change('새 장면');
	v.change('공통 글', 1);
	v.submit().click();
	v.submit().click();
	expect(v.submit().disabled).toBe(true);
	expect(area.readOnly).toBe(true);
	v.state({ at: 3 });
	expect(v.areas()[0]).toBe(area);
	expect(save).toHaveBeenCalledTimes(1);
	expect(save.mock.calls[0]?.[0].beat.value).toBe(1);
	pending.resolve(null);
	await pending.promise;
	expect(v.text('.ph-presenter-notes-body')).toContain('노트가 없습니다');
	v.state({ at: 2 });
	expect(v.text('.ph-presenter-notes-body')).toBe('공통 글');
	v.state({ at: 1 });
	expect(v.text('.ph-presenter-notes-body')).toBe('새 장면공통 글');
	v.state({ at: 0 });
	expect(v.text('.ph-presenter-notes-body')).toBe('공통 글');
});

it('실패하면 입력을 보존하고 다시 저장할 수 있다. 상대 창이 다른 판이면 새 편집을 열지 않는다', async () => {
	const v = editor(async () => '다른 곳에서 저장했습니다');
	v.state({ at: 0 });
	v.edit.click();
	const area = v.change('고친 노트');
	v.submit().click();
	await Promise.resolve();
	expect(v.text('.ph-note-error')).toBe('다른 곳에서 저장했습니다');
	expect(area.value).toBe('고친 노트');
	expect(area.readOnly).toBe(false);
	expect(v.submit().disabled).toBe(false);
	v.state({ input: 'b'.repeat(64) });
	area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	expect(v.edit.hidden).toBe(true);
});

it('다른 곳에서 고친 판이면 새 편집은 닫되 열어 둔 초안과 발표 조작은 남긴다', () => {
	const v = editor();
	v.state();
	v.changed(true);
	expect(v.edit.hidden).toBe(true);
	v.edit.click();
	expect(v.areas()).toHaveLength(0);
	expect(v.next.disabled).toBe(false);
	v.changed(false);
	expect(v.edit.hidden).toBe(false);
	v.edit.click();
	const area = v.change('복사할 글');
	v.changed(true);
	expect(v.areas()[0]).toBe(area);
	expect(area.value).toBe('복사할 글');
	area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	expect(v.edit.hidden).toBe(true);
});
