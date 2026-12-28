import { describe, expect, it } from 'vitest';
import { closeView, openView } from './view-harness.client.ts';

describe('발표자 보기의 배치', () => {
	it('다음 장면의 멈춤점 대사를 먼저 읽고, 구간 안에서 같은 노트를 되풀이하거나 마지막에 남기지 않는다', () => {
		const view = openView();
		const cue = () => view.text('.ph-presenter-cue');
		view.state({ at: 0 });
		expect(cue()).toBe('멈춤점에서만');
		view.state({ at: 1 });
		expect(cue()).toBe('');
		view.state({ at: 2 });
		expect(cue()).toBe('');
		view.state({ at: 3 });
		expect(cue()).toBe('셋째 구간');
		view.state({ at: 5 });
		expect(cue()).toBe('');
	});

	it('모르는 배치를 건너뛰고, 바꾼 배치는 다시 열어도 기억한다', () => {
		const store = new Map([['layout', 'invalid']]);
		const memory = {
			get: (name: string) => store.get(name) ?? null,
			set: (name: string, value: string | null) => {
				if (value === null) store.delete(name);
				else store.set(name, value);
			}
		};
		const view = openView({ memory });
		const select = view.q<HTMLSelectElement>('.ph-presenter-layout');
		expect(select.value).toBe('cue');
		select.value = 'focus';
		select.dispatchEvent(new Event('change'));
		expect(view.q<HTMLElement>('main').dataset.layout).toBe('focus');
		closeView();
		expect(openView({ memory }).q<HTMLSelectElement>('.ph-presenter-layout').value).toBe('focus');
	});
});
