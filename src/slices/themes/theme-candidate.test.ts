import { afterEach, expect, it, vi } from 'vitest';
import { candidateForm } from './theme-candidate.svelte.ts';

afterEach(() => vi.unstubAllGlobals());

it('503 뒤 세대가 바뀌어도 같은 번호와 본문으로 재시도하고 200에서 저장을 확정한다', async () => {
	const bodies: string[] = [];
	vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
		bodies.push(String(init.body));
		if (bodies.length === 1) return Response.json({ message: '결과 미확인' }, { status: 503 });
		if (bodies.length === 2) return Response.json({ message: '외부 변경을 먼저 확인해 주세요.' }, { status: 409 });
		return Response.json({ id: 'wide' });
	});
	const { form, submit } = candidateForm('/api/themes', 'default', null);
	form.id = 'wide';
	form.name = '넓은 여백';
	await submit({ '--layout-margin-left': '84' }, 'a'.repeat(16), 720);
	expect(form.saved).toBe('');
	expect(form.retry).toBe(bodies[0]);
	expect(JSON.parse(form.retry).number).toBeTruthy();
	await submit({}, 'b'.repeat(16), 800);
	expect(form.retry).toBe(bodies[0]);
	await submit({}, 'b'.repeat(16), 800);
	expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
	expect(form.saved).toBe('wide');
	expect(form.retry).toBe('');
});
