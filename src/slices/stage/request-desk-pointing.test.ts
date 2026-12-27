import { describe, expect, it, vi } from 'vitest';
import { deferred, flush } from './deck-player-harness.client.ts';
import type { FoundObject } from './object.wire.ts';
import { act, aim, back, box, cancel, field, hover, layer, leave, present, press, problem, refused, send, tap, thing } from './request-desk-harness.client.ts';

// 요청을 적으며 그림을 가리키기. 화면의 1px 이 덱의 2px 이고 그림은 화면의 (100, 50) 에서 시작한다.

const bar = thing('막대', 200, 100);
const object = { name: '막대', data: { value: '3' }, from: '/title', code: { file: 'scenes/a/index.ts', line: 7, nth: 2, of: 3 } };
const shown = (h: Awaited<ReturnType<typeof present>>['h']): [string | null, string][] =>
	[...layer(h).querySelectorAll<HTMLElement>('.ph-mark')].map((mark) => [mark.textContent, `${mark.style.left} ${mark.style.top}`]);

describe('요청을 적으며 그림을 가리키기', () => {
	it('칸이 열려 있고 그림이 서 있을 때만 그림 위에 층을 덮는다', async () => {
		const { h } = await present();
		expect(layer(h).hidden).toBe(true);
		await press('KeyR');
		const { left, top, width, height } = layer(h).style;
		expect([layer(h).hidden, left, top, width, height]).toEqual([false, '100px', '50px', '640px', '400px']);
		await press('Escape', { key: 'Escape' });
		expect(layer(h).hidden).toBe(true);
	});

	it('누른 물체에 번호를 붙여 커서 자리에 넣고, 물체의 이름과 자료, 코드 줄을 함께 남긴다', async () => {
		const { h, hub } = await present();
		hub.found = bar;
		await press('KeyR');
		field(h).value = '를 키워 줘';
		field(h).setSelectionRange(0, 0);
		await tap(h, [220, 110]);
		expect([field(h).value, field(h).selectionStart, document.activeElement]).toEqual(['①를 키워 줘', 1, field(h)]);
		expect(shown(h)).toEqual([['①', '15.625% 12.5%']]);
		send(h).click();
		await flush();
		expect(hub.sent[0]?.body).toEqual({
			deck: 'demo', text: '①를 키워 줘',
			target: { segment: 's1', marks: [{ n: 1, region: { x: 200, y: 100, w: 101, h: 50 }, object }] }
		});
	});

	it('번호표는 네모 왼쪽에 두고, 화면 왼쪽 끝이라 설 자리가 없으면 위에, 위에도 없으면 네모 안에 둔다', async () => {
		const { h, hub } = await present();
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 400));
		await press('KeyR');
		for (const [x, y] of [[60, 20], [40, 60], [40, 20]]) {
			hub.found = thing('막대', x, y);
			await tap(h, [x, y]);
		}
		expect([...layer(h).querySelectorAll<HTMLElement>('.ph-mark')].map((mark) => mark.dataset.badge)).toEqual([undefined, 'above', 'inside']);
	});

	it('앞글자에 붙지 않게 한 칸 띄우고, 같은 물체를 다시 누르면 같은 번호를 넣는다', async () => {
		const { h, hub } = await present();
		hub.found = bar;
		await press('KeyR');
		await tap(h, [220, 110]);
		hub.found = thing('선', 600, 300);
		await tap(h, [400, 200]);
		hub.found = bar;
		await tap(h, [220, 110]);
		expect(field(h).value).toBe('① ② ①');
		expect(shown(h).map(([n]) => n)).toEqual(['①', '②']);
	});

	it('끌어서 두른 자리를 영역으로 남긴다. 그림 밖은 잘라 낸다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		await tap(h, [300, 150], [200, 100]);
		await tap(h, [700, 430], [900, 900]);
		await leave(h, field(h).value);
		expect(hub.sent[0]?.body.target.marks).toEqual([
			{ n: 1, region: { x: 200, y: 100, w: 200, h: 100 } }, { n: 2, region: { x: 1200, y: 760, w: 80, h: 40 } }
		]);
	});

	it('물체가 없는 곳을 누르면 누른 자리를 작은 네모로 남긴다. 손이 조금 떨려도 누른 것이다', async () => {
		const { h, hub } = await present();
		await press('KeyR');
		await tap(h, [200, 100], [202, 102]);
		await leave(h, field(h).value);
		expect(hub.sent[0]?.body.target.marks).toEqual([{ n: 1, region: { x: 180, y: 80, w: 40, h: 40 } }]);
	});

	it('글에서 번호를 지우면 그림에서도 사라지고 남기지 않는다. 다시 적으면 돌아온다', async () => {
		const { h, hub } = await present();
		hub.found = bar;
		await press('KeyR');
		await tap(h, [220, 110]);
		const write = (text: string): void => {
			field(h).value = text;
			field(h).dispatchEvent(new Event('input', { bubbles: true }));
		};
		write('글');
		expect(shown(h)).toEqual([]);
		write('① 글');
		expect(shown(h)).toHaveLength(1);
		await leave(h, '글');
		expect(hub.sent[0]?.body).toEqual({ deck: 'demo', target: { segment: 's1' }, text: '글' });
	});

	it('마우스를 올리면 물체의 둘레와 이름을 보이고, 층을 벗어나면 지운다', async () => {
		const { h, hub } = await present();
		hub.found = { ...bar, id: 'b3' };
		await press('KeyR');
		await hover(h, 220, 110);
		expect([aim(h).hidden, aim(h).textContent, aim(h).style.left]).toEqual([false, '막대 b3', '15.625%']);
		layer(h).dispatchEvent(new PointerEvent('pointerleave'));
		expect(aim(h).hidden).toBe(true);
	});

	it('누른 자리의 답이 오기 전에 보내면 기다렸다가 번호를 넣어 보낸다', async () => {
		const { h, hub } = await present();
		const answer = deferred<FoundObject | null>();
		hub.found = () => answer.promise;
		await press('KeyR');
		field(h).value = '키워 줘';
		await tap(h, [220, 110]);
		send(h).click();
		await flush();
		expect(hub.sent).toEqual([]);
		answer.resolve(bar);
		await flush();
		expect(hub.sent[0]?.body).toMatchObject({ text: '키워 줘 ①' });
		expect(hub.sent[0]?.body.target.marks).toHaveLength(1);
	});

	it('답을 기다리는 사이에 취소하면 보내지 않는다. 늦은 답은 다시 열어 쓰는 글을 건드리지 않는다', async () => {
		const { h, hub } = await present();
		const answer = deferred<FoundObject | null>();
		hub.found = () => answer.promise;
		await press('KeyR');
		field(h).value = '키워 줘';
		await tap(h, [220, 110]);
		send(h).click();
		cancel(h).click();
		await press('KeyR');
		field(h).value = '아직 쓰는 글';
		answer.resolve(bar);
		await flush();
		expect([hub.sent, field(h).value, box(h).hidden]).toEqual([[], '아직 쓰는 글', false]);
	});

	it('답이 오래 오지 않으면 누른 자리를 작은 네모로 남긴다', async () => {
		const { h, hub } = await present();
		hub.found = () => new Promise(() => {});
		await press('KeyR');
		await tap(h, [200, 100]);
		expect(field(h).value).toBe('');
		h.fire(4000);
		await flush();
		expect(field(h).value).toBe('①');
	});

	it('칸을 닫은 뒤에 온 답은 글에 넣지 않는다', async () => {
		const { h, hub } = await present();
		const answer = deferred<FoundObject | null>();
		hub.found = () => answer.promise;
		await press('KeyR');
		await tap(h, [220, 110]);
		await press('Escape', { key: 'Escape' });
		answer.resolve(bar);
		await flush();
		expect(field(h).value).toBe('');
	});

	it('다른 슬라이드에서 열면 그림을 고르지 못하고, 단추로 그 슬라이드에 가면 다시 고른다', async () => {
		const { h, hub } = await present();
		hub.found = bar;
		await press('KeyR');
		await tap(h, [220, 110]);
		await press('Escape', { key: 'Escape' });
		await press('ArrowRight');
		await press('ArrowRight');
		await press('KeyR');
		expect([layer(h).hidden, back(h).hidden, shown(h)]).toEqual([true, false, []]);
		back(h).click();
		await flush();
		expect([layer(h).hidden, back(h).hidden, shown(h).length, box(h).hidden]).toEqual([false, true, 1, false]);
	});

	it('누른 자리의 답이 오기 전에 다른 슬라이드에 갔다 와도 누른 물체와 번호를 함께 남긴다', async () => {
		for (const returned of [false, true]) {
			const { h, hub } = await present();
			const answer = deferred<FoundObject | null>();
			hub.found = () => answer.promise;
			await press('KeyR');
			field(h).value = '키워 줘';
			await tap(h, [220, 110]);
			field(h).blur();
			await press('ArrowRight');
			await press('ArrowRight');
			expect(layer(h).hidden).toBe(true);
			// 답은 떠나 있는 동안에도, 돌아온 뒤에도 올 수 있다
			if (!returned) answer.resolve(bar);
			await flush();
			back(h).click();
			await flush();
			send(h).click();
			await flush();
			answer.resolve(bar);
			await flush();
			expect(hub.sent.map(({ body }) => body)).toEqual([{
				deck: 'demo', text: '키워 줘 ①', target: { segment: 's1', marks: [{ n: 1, region: { x: 200, y: 100, w: 101, h: 50 }, object }] }
			}]);
			h.close();
		}
	});

	it('답을 기다리는 사이에 내려 둔 글로 바꾸면 늦은 번호를 그 글에 넣지 않는다', async () => {
		const { h, hub } = await present();
		hub.next = () => refused(403, null);
		await leave(h, '남기지 못한 글');
		const answer = deferred<FoundObject | null>();
		hub.found = () => answer.promise;
		await press('KeyR');
		field(h).value = '쓰던 글';
		await tap(h, [220, 110]);
		await act(h, 'rewrite');
		answer.resolve(bar);
		await flush();
		expect([field(h).value, shown(h)]).toEqual(['남기지 못한 글', []]);
	});

	it('번호는 스무 개까지 붙이고, 다 쓰면 알린다', async () => {
		const { h } = await present();
		await press('KeyR');
		field(h).value = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
		await tap(h, [200, 100], [300, 200]);
		expect([field(h).value.length, problem(h)]).toEqual([20, '번호는 20개까지 붙일 수 있습니다.']);
	});

	it('둘째 손가락이나 오른쪽 단추는 고르지 않는다', async () => {
		const { h } = await present();
		await press('KeyR');
		await tap(h, [200, 100], [300, 200], { button: 2 });
		await tap(h, [200, 100], [300, 200], { isPrimary: false });
		expect(field(h).value).toBe('');
	});
});
