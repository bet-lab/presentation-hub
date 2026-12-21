/** 포커스가 돌아오고 닫힘 애니메이션만 남은 층은 두 번째 Escape를 막지 않는다. */
import { expect, it } from 'vitest';
import { panelEscape } from './keyboard.client.ts';

it('열린 팔레트가 닫힌 뒤 바로 누른 Escape만 패널에 도달하고 한글 조합과 메모 입력은 그대로 둔다', () => {
	const area = document.createElement('div');
	area.dataset.library = '';
	const palette = document.createElement('div');
	palette.setAttribute('role', 'dialog');
	const button = document.createElement('button');
	const field = document.createElement('textarea');
	area.append(button, field);
	document.body.append(area, palette);
	const hits: boolean[] = [];
	area.addEventListener('keydown', (event) => hits.push(panelEscape(event)));
	try {
		palette.dataset.state = 'open';
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		palette.dataset.state = 'closed';
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
		field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(hits).toEqual([false, true, false, false]);
	} finally {
		area.remove();
		palette.remove();
	}
});
