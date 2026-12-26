import { expect, it, onTestFinished, vi } from 'vitest';
import { newReferenceText, readAddress } from './new-reference.client.ts';
import { showNewReference } from './new-reference-harness.svelte.ts';

vi.mock('$app/navigation', () => ({ goto: async () => {} }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult: vi.fn() }));

it('주소창에서 복사한 글과 앞을 빼고 적은 주소를 받고, 모을 수 없는 주소는 거절한다', () => {
	expect(readAddress('  https://example.com/a?b=1#c \n')).toBe('https://example.com/a?b=1#c');
	expect(readAddress('example.com/work')).toBe('https://example.com/work');
	expect(readAddress('http://example.com')).toBe('http://example.com');
	expect(readAddress('https://한글.kr/작업')).toBe('https://한글.kr/작업');
	for (const value of ['', '  ', '첫 화면이 좋은 곳', 'example', 'ftp://example.com/a', 'file:///a.pdf', 'javascript:alert(1)',
		'https://localhost:3000/', 'https://name:secret@example.com/', 'https://example.com/a b']) expect(readAddress(value), value).toBeNull();
});

it('요청 글은 할 일, 주소, 설명의 차례이고 설명은 비워도 된다', () => {
	expect(newReferenceText('https://example.com/', ' 첫 화면의 여백이 좋습니다. '))
		.toBe('새 참고를 추가해 주세요.\nhttps://example.com/\n첫 화면의 여백이 좋습니다.');
	expect(newReferenceText('https://example.com/', ' ')).toBe('새 참고를 추가해 주세요.\nhttps://example.com/');
});

it('고른 묶음은 그 요청에만 쓰고, 다른 묶음으로 옮겨 다시 열면 보던 묶음에서 시작한다. 쓰던 글이 있으면 그 묶음도 남긴다', async () => {
	const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
	const create = vi.fn(async () => ({ ok: true as const, request: { id: 'r1' } }));
	const sets = ['cover', 'chart', 'map'].map((id) => ({ id, name: id }));
	const { close, look } = showNewReference({
		workspace: null, sets, current: 'cover', keepDrafts: () => {},
		client: Object.assign(Object.create(null), { create, refresh: async () => {} }),
		snapshot: { workspace: null, writable: true, held: false, loading: false, disconnected: false, error: null, detail: null, revision: 0, requests: [] }
	});
	onTestFinished(close);
	const find = (selector: string) => {
		const found = document.querySelector<HTMLElement>(selector);
		if (!found) throw new Error(selector + ' 이 없다');
		return found;
	};
	const press = async (selector: string) => { find(selector).click(); await settle(); };
	const chosen = () => { const select = find('[role=dialog] select'); return select instanceof HTMLSelectElement ? select : undefined; };
	const choose = async (id: string) => {
		const select = chosen();
		if (select) select.value = id;
		select?.dispatchEvent(new Event('change', { bubbles: true }));
		await settle();
	};
	const type = async (text: string) => {
		const field = find('[role=dialog] input');
		if (field instanceof HTMLInputElement) field.value = text;
		field.dispatchEvent(new Event('input', { bubbles: true }));
		await settle();
	};
	const closed = () => vi.waitFor(() => expect(document.querySelector('[role=dialog]')).toBeNull());
	const cancel = async () => { await press('[role=dialog] [data-dialog-close]'); await closed(); };

	await press('[data-new-reference]');
	expect(chosen()?.value).toBe('cover');
	await choose('chart');
	await type('https://example.com/a');
	await press('[role=dialog] [type=submit]');
	expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ target: { set: 'chart' } }));
	await closed();
	look('map');
	await press('[data-new-reference]');
	expect(chosen()?.value).toBe('map');

	await choose('cover');
	await cancel();
	await press('[data-new-reference]');
	expect(chosen()?.value).toBe('map');
	await choose('cover');
	await type('https://example.com/b');
	await cancel();
	await press('[data-new-reference]');
	expect(chosen()?.value).toBe('cover');

	// 직접 고르지 않고 보던 묶음으로 쓰던 글도 그 묶음에 남는다.
	await type('');
	await cancel();
	await press('[data-new-reference]');
	expect(chosen()?.value).toBe('map');
	await type('https://example.com/c');
	await cancel();
	look('chart');
	await press('[data-new-reference]');
	expect(chosen()?.value).toBe('map');
});
