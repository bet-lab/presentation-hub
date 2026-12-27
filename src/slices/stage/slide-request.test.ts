import { describe, expect, it } from 'vitest';
import { deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';
import type { PostJson } from './slide-request.client.ts';

// 발표 화면에서 요청 남기기. 덱은 구간 둘(s1 은 도착과 진행도 0.5 의 멈춤점, s2 는 진행도 1 에서 도착)이다. 허브의 답은 시험이 정한다.

const requests = { url: '/api/w/draft/requests', deck: 'demo' };
type Answer = Awaited<ReturnType<PostJson>>;
const saved = (): Answer => ({ status: 201, body: { id: 'x' } });
const refused = (status: number, body: unknown): Answer => ({ status, body });

type Sent = { path: string; body: unknown };

/** 요청을 받을 곳이 있는 발표 문서. answer 를 바꾸면 다음에 보낸 것부터 그 답을 받는다 */
async function present(answer: () => Promise<Answer> | Answer = saved): Promise<{ h: Harness; sent: Sent[]; answers: { next: typeof answer } }> {
	const sent: Sent[] = [];
	const answers = { next: answer };
	const h = start({
		boot: deckBoot('present', { requests }),
		postJson: async (path, body) => {
			sent.push({ path, body: JSON.parse(body) });
			return answers.next();
		}
	});
	h.begin(0);
	await flush();
	return { h, sent, answers };
}

/** 답을 붙잡아 둔 허브. done 이 답을 놓는다 */
function held(response: () => Answer): { answer: () => Promise<Answer>; done(): Promise<void> } {
	const waiting = Promise.withResolvers<Answer>();
	return { answer: () => waiting.promise, done: async () => { waiting.resolve(response()); await flush(); } };
}

const find = <T extends Element>(h: Harness, selector: string): T => {
	const found = h.root.querySelector<T>(selector);
	if (found === null) throw new Error(`${selector} 가 없다`);
	return found;
};
const box = (h: Harness): HTMLFormElement => find(h, 'form.ph-request');
const field = (h: Harness): HTMLTextAreaElement => find(h, '.ph-request textarea');
const send = (h: Harness): HTMLButtonElement => find(h, '.ph-request-send');
const cancel = (h: Harness): HTMLButtonElement => find(h, '.ph-request button[type="button"]');
const opener = (h: Harness): HTMLButtonElement => find(h, 'button.ph-slide-request');
const name = (h: Harness): string | null => find(h, '.ph-request-name').textContent;
const problem = (h: Harness): string | null => find(h, '.ph-request-problem').textContent;
const note = (h: Harness): string | null => find(h, '.ph-control-note').textContent;
/** 초점이 있는 곳(없으면 문서)에서 키를 누른다 */
const press = async (code: string, init: KeyboardEventInit = {}): Promise<void> => {
	const target = document.activeElement ?? document.body;
	target.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init }));
	target.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true }));
	await flush();
};
/** 칸을 열어 적고 남긴다 */
const leave = async (h: Harness, text: string): Promise<void> => {
	if (box(h).hidden) await press('KeyR');
	field(h).value = text;
	send(h).click();
	await flush();
};
const nexts = (h: Harness): number => h.playback.events.filter((e) => 'next' in e).length;

describe('발표 화면에서 요청 남기기', () => {
	it('청중이 보는 구간과 멈춤점의 진행도를 가리킨다. 도착 화면이면 멈춤점을 적지 않는다', async () => {
		const { h, sent } = await present();
		await leave(h, '첫 화면');
		await press('ArrowRight');
		await leave(h, '멈춤점');
		await press('ArrowRight');
		await leave(h, '  둘째 구간\n');
		expect(sent).toEqual([
			{ path: requests.url, body: { deck: 'demo', target: { segment: 's1' }, text: '첫 화면' } },
			{ path: requests.url, body: { deck: 'demo', target: { segment: 's1', beat: 0.5 }, text: '멈춤점' } },
			{ path: requests.url, body: { deck: 'demo', target: { segment: 's2' }, text: '둘째 구간' } }
		]);
	});

	it('R 이나 단추로 여닫고, 남기면 닫히며 어느 슬라이드인지 알린다', async () => {
		const { h } = await present();
		expect(opener(h).getAttribute('aria-label')).toBe('요청 남기기');
		expect(opener(h).dataset.tip).toBe('요청 남기기 (R)');
		expect(box(h).hidden).toBe(true);
		await press('KeyR');
		expect(box(h).hidden).toBe(false);
		expect(name(h)).toBe('1번 슬라이드에 요청');
		expect(document.activeElement).toBe(field(h));
		opener(h).click();
		expect(box(h).hidden).toBe(true);
		opener(h).click();
		await leave(h, '글');
		expect(box(h).hidden).toBe(true);
		expect(note(h)).toBe('1번 슬라이드에 요청을 남겼습니다');
		await press('ArrowRight');
		expect(nexts(h)).toBe(1);
		await press('KeyR');
		expect(field(h).value).toBe('');
	});

	it('적는 동안의 키는 칸의 것이라 덱을 넘기지도 칸을 닫지도 않는다. Ctrl+Enter 로 남긴다', async () => {
		const { h, sent } = await present();
		await press('KeyR');
		for (const code of ['KeyR', 'KeyH', 'Space', 'ArrowRight', 'Enter']) await press(code);
		expect(box(h).hidden).toBe(false);
		expect(nexts(h)).toBe(0);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(sent).toEqual([]);
		field(h).value = '글';
		await press('Enter', { key: 'Enter', ctrlKey: true, isComposing: true });
		expect(sent).toEqual([]);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(sent).toHaveLength(1);
	});

	it('Esc 로 닫으면 쓰던 글이 제 슬라이드에 남고, 취소하면 지우고 지금 슬라이드로 연다', async () => {
		const { h, sent } = await present();
		await press('KeyR');
		field(h).value = '첫 구간의 글';
		await press('Escape', { key: 'Escape', isComposing: true });
		expect(box(h).hidden).toBe(false);
		await press('Escape', { key: 'Escape' });
		expect(box(h).hidden).toBe(true);
		await press('ArrowRight');
		await press('ArrowRight');
		expect(nexts(h)).toBe(2);
		await press('KeyR');
		expect([name(h), field(h).value]).toEqual(['1번 슬라이드에 요청', '첫 구간의 글']);
		cancel(h).click();
		expect(box(h).hidden).toBe(true);
		await leave(h, '둘째 구간의 글');
		expect(sent.map(({ body }) => body)).toEqual([{ deck: 'demo', target: { segment: 's2' }, text: '둘째 구간의 글' }]);
	});

	it('답을 기다리는 동안에는 다시 보내거나 고치지 못하지만 Esc 는 듣는다', async () => {
		const { answer, done } = held(saved);
		const { h, sent } = await present(answer);
		await press('KeyR');
		field(h).value = '글';
		send(h).focus();
		send(h).click();
		await flush();
		expect([send(h).textContent, send(h).disabled, cancel(h).disabled, field(h).readOnly]).toEqual(['남기는 중', true, true, true]);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(sent).toHaveLength(1);
		await press('Escape', { key: 'Escape' });
		expect(box(h).hidden).toBe(true);
		await press('ArrowRight');
		await done();
		// 덱을 넘긴 뒤에는 청중 화면에 아무것도 다시 띄우지 않는다
		expect([box(h).hidden, note(h)]).toEqual([true, '']);
		expect(h.root.querySelectorAll('[data-shown]')).toHaveLength(0);
		await press('KeyR');
		expect([send(h).textContent, send(h).disabled, field(h).readOnly, field(h).value]).toEqual(['남기기', false, false, '']);
	});

	it('칸을 닫고 덱을 넘긴 뒤에 남기지 못했다고 하면, 초점을 빼앗지 않고 글과 까닭을 다시 보인다', async () => {
		const { answer, done } = held(() => refused(403, { message: '읽기 전용입니다.' }));
		const { h, sent, answers } = await present(answer);
		await leave(h, '글');
		await press('Escape', { key: 'Escape' });
		await press('ArrowRight');
		await press('ArrowRight');
		await done();
		expect(box(h).hidden).toBe(false);
		expect(document.activeElement).toBe(document.body);
		expect([name(h), field(h).value, problem(h)]).toEqual(['1번 슬라이드에 요청', '글', '요청을 남기지 못했습니다. 읽기 전용입니다.']);
		answers.next = saved;
		send(h).click();
		await flush();
		expect(sent[1]).toEqual(sent[0]);
		expect(box(h).hidden).toBe(true);
	});

	it.each([
		['서버가 까닭을 적지 않았으면', () => refused(404, null), '요청을 남기지 못했습니다.'],
		['저장된 덱에 없는 슬라이드면', () => refused(422, { message: '요청과 대상을 확인하세요.', issues: [{ rule: 'request-target' }] }),
			'저장된 덱에 이 슬라이드나 멈춤점이 없어 남기지 못했습니다. 글을 복사해 두고, 편집기에서 덱이 저장됐는지 확인한 뒤 새로고침해 주세요.'],
		['저장하다 실패했으면', () => refused(503, { message: '요청의 저장 결과를 확인할 수 없습니다.' }),
			'저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.'],
		['답을 받지 못했으면', () => Promise.reject(new TypeError('끊김')),
			'저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.']
	])('%s 글을 남긴 채 알린다', async (_, answer, message) => {
		const { h } = await present(answer);
		await leave(h, '글');
		expect([box(h).hidden, field(h).value, problem(h), note(h)]).toEqual([false, '글', message, '']);
	});

	it('다시 뜬 칸은 초점이 문서에 있어도 Esc 로 닫힌다', async () => {
		const { answer, done } = held(() => refused(403, null));
		const { h } = await present(answer);
		await leave(h, '글');
		await press('Escape', { key: 'Escape' });
		await done();
		expect([box(h).hidden, document.activeElement]).toEqual([false, document.body]);
		await press('Escape', { key: 'Escape', isComposing: true });
		expect(box(h).hidden).toBe(false);
		await press('Escape', { key: 'Escape' });
		expect([box(h).hidden, field(h).value]).toEqual([true, '글']);
	});

	it('Ctrl+Enter 를 누르고 있어도 한 번만 보낸다. 저장 결과를 모르는 글을 저절로 다시 보내지 않는다', async () => {
		const { h, sent } = await present(() => refused(503, null));
		await press('KeyR');
		field(h).value = '글';
		await press('Enter', { key: 'Enter', ctrlKey: true });
		await press('Enter', { key: 'Enter', ctrlKey: true, repeat: true });
		expect(sent).toHaveLength(1);
		await press('Enter', { key: 'Enter', ctrlKey: true });
		expect(sent).toHaveLength(2);
	});

	it('H 로 숨겨 둔 동안 남기지 못하면 칸을 띄우지 않고, H 를 다시 누르면 글과 까닭을 보인다', async () => {
		const { answer, done } = held(() => refused(403, null));
		const { h } = await present(answer);
		await leave(h, '글');
		await press('Escape', { key: 'Escape' });
		await press('KeyH');
		await done();
		expect(box(h).hidden).toBe(true);
		await press('KeyH');
		expect([box(h).hidden, field(h).value, problem(h)]).toEqual([false, '글', '요청을 남기지 못했습니다.']);
		// 이미 본 것은 다시 띄우지 않는다
		await press('Escape', { key: 'Escape' });
		await press('KeyH');
		await press('KeyH');
		expect(box(h).hidden).toBe(true);
	});

	it('H 로 숨겨 둔 채 R 로 연 칸은 남기지 못해도 그대로 있고 까닭을 보인다', async () => {
		const { h } = await present(() => refused(403, null));
		await press('KeyH');
		await leave(h, '글');
		expect([box(h).hidden, problem(h)]).toEqual([false, '요청을 남기지 못했습니다.']);
		await press('Escape', { key: 'Escape' });
		await press('KeyH');
		expect(box(h).hidden).toBe(true);
	});

	it('H 로 단추를 숨기면 칸도 숨고 쓰던 글은 남는다', async () => {
		const { h } = await present();
		await press('KeyR');
		field(h).value = '글';
		field(h).blur();
		await press('KeyH');
		expect(box(h).hidden).toBe(true);
		await press('KeyR');
		expect(field(h).value).toBe('글');
	});

	it('문서를 닫으면 칸을 거두고, 늦은 답은 아무것도 다시 띄우지 않는다', async () => {
		const { answer, done } = held(saved);
		const { h } = await present(answer);
		await leave(h, '글');
		h.close();
		expect(h.root.querySelector('.ph-request')).toBeNull();
		await done();
		expect(h.timers().filter((ms) => ms === 2500)).toEqual([]);
	});

	it('요청을 받을 곳을 싣지 않았거나 보낼 길이 없는 문서에는 단추도 칸도 없고, R 은 아무 일도 하지 않는다', async () => {
		for (const o of [{ boot: deckBoot('present'), postJson: async () => saved() }, { boot: deckBoot('present', { requests }) }]) {
			const h = start(o);
			h.begin(0);
			await flush();
			await press('KeyR');
			expect(h.root.querySelector('.ph-slide-request, .ph-request')).toBeNull();
			h.close();
		}
	});
});
