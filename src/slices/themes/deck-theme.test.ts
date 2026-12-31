/** 테마 화면에서 덱의 테마를 바꾼다. 화면이 보인 테마에서만 바꾸고, 그 사이 다른 탭이 고친 덱의 나머지는 그대로 남긴다. */
import { expect, it } from 'vitest';
import { changeDeckTheme } from './deck-theme.client.ts';

const first = { v: 1, id: 'rules', title: '규칙', theme: 'default', segments: [{ id: 'a', seed: 1, props: { title: '처음' } }] };

/** 태그를 확인하고 한 판씩 저장하는 덱 한 개. before 는 그 번째 PUT 이 닿기 직전에 다른 탭이 하는 일이다. */
function server({ before = [], answers = [], headers = {} }: {
	before?: (() => void)[]; answers?: ((save: () => void) => Response)[]; headers?: Record<string, string>;
} = {}) {
	let deck: Record<string, unknown> = structuredClone(first);
	let version = 1;
	const puts: Headers[] = [];
	const tag = () => '"' + String(version).padStart(64, '0') + '"';
	const write = (next: Record<string, unknown>) => { deck = next; version += 1; };
	const request: typeof fetch = async (url, init) => {
		expect(url).toBe('/api/decks/rules');
		if (init?.method !== 'PUT') {
			return new Response(JSON.stringify(deck), { headers: { etag: tag(), 'x-deck-writable': '1', ...headers } });
		}
		puts.push(new Headers(init.headers));
		before.shift()?.();
		const save = () => write(JSON.parse(String(init.body)));
		const answer = answers.shift();
		if (answer) return answer(save);
		if (new Headers(init.headers).get('if-match') !== tag()) return new Response(null, { status: 412 });
		save();
		return new Response(null, { status: 204, headers: { etag: tag() } });
	};
	return { request, puts, get deck() { return deck; }, edit: (patch: Record<string, unknown>) => write({ ...deck, ...patch }) };
}

const target = { id: first.id, title: first.title, slides: first.segments.length };
const move = (request: typeof fetch, from = 'default', to = 'paper') => changeDeckTheme({ url: '/api/decks/rules', target, from, to }, request);

it.each([{ id: 'other' }, { title: '다른 덱' }, { segments: [] }, { segments: [...first.segments, { id: 'b' }] }])(
	'화면에서 확인한 덱과 범위가 달라졌으면 알림을 받기 전에도 저장하지 않는다 · %o', async (patch) => {
		const site = server();
		site.edit(patch);
		expect(await move(site.request)).toMatchObject({ ok: false, changed: true });
		expect(site.puts).toHaveLength(0);
	}
);

it('412 뒤에도 장수를 대조해 범위가 달라졌으면 새 판에 자동으로 다시 보내지 않는다', async () => {
	const site = server({ before: [() => site.edit({ segments: [...first.segments, { id: 'b' }] })] });
	expect(await move(site.request)).toMatchObject({ ok: false, changed: true });
	expect(site.puts).toHaveLength(1);
	expect(site.deck.theme).toBe('default');
});

it('덱을 읽는 사이에 새 테마를 사용하지 않게 됐으면 저장하지 않고, 다시 보내기 전에도 확인한다', async () => {
	let retired = '';
	const apply = (site: ReturnType<typeof server>) =>
		changeDeckTheme({ url: '/api/decks/rules', target, from: 'default', to: 'paper', refusal: () => retired }, site.request);
	const site = server({ before: [() => { site.edit({ title: first.title, notes: '다른 탭' }); retired = '사용 안 함'; }] });
	expect(await apply(site)).toMatchObject({ ok: false, message: '사용 안 함' });
	expect([site.puts.length, site.deck.theme]).toEqual([1, 'default']);
	expect(await apply(site)).toEqual({ ok: false, message: '사용 안 함' });
	expect(site.puts).toHaveLength(1);
});

it('적용할 수 있는지 물은 답이 올 때까지 저장을 보내지 않는다', async () => {
	const asked = Promise.withResolvers<string>();
	const site = server();
	const change = changeDeckTheme({ url: '/api/decks/rules', target, from: 'default', to: 'paper', refusal: () => asked.promise }, site.request);
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(site.puts).toHaveLength(0);
	asked.resolve('한국어만 지원');
	expect(await change).toEqual({ ok: false, message: '한국어만 지원' });
	expect(site.puts).toHaveLength(0);
});

it('보낼 때마다 방금 읽은 덱의 언어로 확인한다. 화면을 읽은 뒤 다른 탭이 언어를 바꿨어도 맞지 않는 테마를 적용하지 않는다', async () => {
	const apply = (site: ReturnType<typeof server>) => changeDeckTheme({
		url: '/api/decks/rules', target, from: 'default', to: 'paper', refusal: (language) => language === 'en' ? '영어 덱' : ''
	}, site.request);
	const early = server();
	early.edit({ language: 'en' });
	expect(await apply(early)).toEqual({ ok: false, message: '영어 덱' });
	expect(early.puts).toHaveLength(0);
	const late = server({ before: [() => late.edit({ language: 'en' })] });
	expect(await apply(late)).toMatchObject({ ok: false, message: '영어 덱' });
	expect([late.puts.length, late.deck.theme]).toEqual([1, 'default']);
	// 다른 탭이 맞는 언어로 바꾸거나 지웠으면 적용한다
	late.edit({ language: undefined });
	expect(await apply(late)).toEqual({ ok: true });
});

it('읽은 판의 태그로 테마만 바꾸고, 같은 길로 되돌린다', async () => {
	const site = server();
	expect(await move(site.request)).toEqual({ ok: true });
	expect(site.deck).toEqual({ ...first, theme: 'paper' });
	expect(site.puts[0]?.get('if-match')).toMatch(/^"0{63}1"$/);
	expect(site.puts[0]?.get('x-deck-operations')).toBe('setDeck');
	expect(await move(site.request, 'paper', 'default')).toEqual({ ok: true });
	expect(site.deck).toEqual(first);
});

it('저장 직전 다른 탭이 제목을 고치면 새 판에 다시 쓰지 않는다', async () => {
	const site = server({ before: [() => site.edit({ title: '새 제목' })] });
	expect(await move(site.request)).toMatchObject({ ok: false, changed: true });
	expect(site.deck).toEqual({ ...first, title: '새 제목' });
	expect(site.puts).toHaveLength(1);
});

it.each(['paper', 'night'])('다른 탭이 먼저 %s 테마로 바꾼 것을 내 성공으로 보지 않는다', async (theme) => {
	const site = server({ before: [() => site.edit({ theme })] });
	expect(await move(site.request)).toMatchObject({ ok: false, replaced: true });
	expect(await move(site.request)).toMatchObject({ ok: false, message: expect.stringContaining('다른 곳에서') });
	expect(site.deck.theme).toBe(theme);
	expect(site.puts).toHaveLength(1);
});

it('답을 잃어 저장 주체를 알 수 없으면 성공을 알리거나 다시 쓰지 않는다', async () => {
	const done = server({ answers: [(save) => { save(); throw new TypeError('끊겼다'); }] });
	expect(await move(done.request)).toMatchObject({ ok: false, observed: true, message: expect.stringContaining('저장 결과') });
	expect(done.puts).toHaveLength(1);
	const lost = server({ answers: [() => new Response(null, { status: 503 })] });
	expect(await move(lost.request)).toMatchObject({ ok: false });
	expect(lost.deck.theme).toBe('default');
});

it('서버가 덱을 거절하면 다시 보내지 않고 그 이유를 전한다', async () => {
	const site = server({ answers: [() => Response.json({ message: '덱의 내용을 확인해 주세요.', issues: [{ message: '없는 장면' }] }, { status: 422 })] });
	expect(await move(site.request)).toEqual({ ok: false, message: '덱의 내용을 확인해 주세요. 없는 장면' });
	expect(site.puts).toHaveLength(1);
});

it.each([
	[{ 'x-deck-writable': '0' }, '여기에서는 덱을 저장할 수 없습니다.'],
	[{ 'x-deck-writable': '0', 'x-deck-held': 'live' }, '허브 밖에서 파일이 바뀌어 저장을 잠시 멈췄습니다.']
])('쓸 수 없는 곳에는 보내지 않는다', async (headers, message) => {
	const site = server({ headers });
	expect(await move(site.request)).toEqual({ ok: false, message });
	expect(site.puts).toHaveLength(0);
});

it('덱이 없거나 덱이 아닌 답이면 보내지 않는다', async () => {
	const gone = await changeDeckTheme({ url: '/x', target, from: 'default', to: 'paper' }, async () => new Response(null, { status: 404 }));
	expect(gone).toEqual({ ok: false, message: '덱을 찾지 못했습니다.' });
	const broken = await changeDeckTheme({ url: '/x', target, from: 'default', to: 'paper' }, async () => new Response('<html>'));
	expect(broken).toEqual({ ok: false, message: '덱을 불러오지 못했습니다.' });
});

it('전체 비교 뒤 내용만 달라져도 그 판으로 적용하지 않는다', async () => {
	const site = server();
	site.edit({ type: { scale: 1.25 } });
	const result = await changeDeckTheme({
		url: '/api/decks/rules', target: { ...target, tag: '"' + '1'.padStart(64, '0') + '"' }, from: 'default', to: 'paper'
	}, site.request);
	expect(result).toMatchObject({ ok: false, changed: true });
	expect(site.puts).toHaveLength(0);
});

it('다른 창이 이전 테마를 거쳐 적용한 테마로 돌아왔으면 지금 판으로 되돌린다', async () => {
	const site = server();
	await move(site.request);
	site.edit({ theme: 'default' });
	site.edit({ theme: 'paper', title: '다른 창의 제목' });
	expect(await changeDeckTheme({ url: '/api/decks/rules', target: { id: first.id }, from: 'paper', to: 'default' }, site.request)).toEqual({ ok: true });
	expect(site.deck).toEqual({ ...first, title: '다른 창의 제목' });
});
