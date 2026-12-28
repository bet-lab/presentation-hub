import { afterEach, expect, it } from 'vitest';
import { leaveToast } from './toast-focus.ts';

afterEach(() => { document.body.replaceChildren(); });

it('알림의 단추에 있는 초점은 떼고, 다른 곳에 있는 초점은 그대로 둔다', () => {
	document.body.innerHTML = '<div role="dialog"><button id="cell"></button></div><ol data-sonner-toaster><li><button id="undo"></button></li></ol>';
	const [cell, undo] = ['cell', 'undo'].map((id) => document.getElementById(id));
	undo?.focus();
	leaveToast();
	expect(document.activeElement).toBe(document.body);
	cell?.focus();
	leaveToast();
	expect(document.activeElement).toBe(cell);
});
