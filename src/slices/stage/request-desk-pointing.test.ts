import { describe, expect, it, vi } from 'vitest';
import { deferred, flush } from './deck-player-harness.client.ts';
import type { FoundObject } from './object.wire.ts';
import { act, aim, back, box, cancel, coverNote, field, firstMark, hover, layer, leave, marksList, name, present, press, problem, refused, send, status, tap, thing, toggleCollapse } from './request-desk-harness.client.ts';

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

	it('마우스를 올리면 물체의 둘레와 이름·핵심 자료를 보이고, 층을 벗어나면 지운다', async () => {
		const { h, hub } = await present();
		hub.found = {
			...bar, name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1'
		};
		await press('KeyR');
		await hover(h, 220, 110);
		expect([aim(h).hidden, aim(h).textContent, aim(h).style.left]).toEqual([false, '점 1-2 · 규칙 30 · 20세대 · 52.7', '15.625%']);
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

	it('열어 둔 채 다른 슬라이드로 넘기면 그림을 고르지 못하고, 단추로 그 슬라이드에 가면 다시 고른다', async () => {
		const { h, hub } = await present();
		hub.found = bar;
		await press('KeyR');
		await tap(h, [220, 110]);
		field(h).blur();
		await press('ArrowRight');
		await press('ArrowRight');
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

	it('스무 번호를 다 쓰면 알리고, 빈 번호가 다시 생기면 안내를 거둔다', async () => {
		const { h } = await present();
		await press('KeyR');
		field(h).value = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
		await tap(h, [200, 100], [300, 200]);
		expect([field(h).value.length, problem(h)]).toEqual([20, '번호는 20개까지 붙일 수 있습니다.']);
		field(h).value = field(h).value.slice(0, -1);
		field(h).dispatchEvent(new Event('input', { bubbles: true }));
		expect(problem(h)).toBe('');
		await tap(h, [200, 100], [300, 200]);
		expect([field(h).value.at(-1), problem(h)]).toEqual(['⑳', '']);
	});

	it('둘째 손가락이나 오른쪽 단추는 고르지 않는다', async () => {
		const { h } = await present();
		await press('KeyR');
		await tap(h, [200, 100], [300, 200], { button: 2 });
		await tap(h, [200, 100], [300, 200], { isPrimary: false });
		expect(field(h).value).toBe('');
	});

	it('고른 뒤에도 칸 안에 번호와 이름·핵심 자료가 보이고, 삭제하면 글의 번호와 표시가 함께 빠진다', async () => {
		const { h, hub } = await present();
		hub.found = {
			...bar, name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1'
		};
		await press('KeyR');
		await tap(h, [220, 110]);
		expect(marksList(h).map((row) => row.textContent)).toEqual([expect.stringContaining('규칙 30 · 20세대 · 52.7')]);
		marksList(h)[0]?.querySelector<HTMLButtonElement>('[data-mark-act="remove"]')?.click();
		await flush();
		expect([field(h).value, marksList(h).length, shown(h).length]).toEqual(['', 0, 0]);
	});

	it('빈 곳 클릭이나 시간 초과는 영역만 표시임을 명시하고 다시 고르기·삭제를 제공한다', async () => {
		const { h, hub } = await present();
		hub.found = () => new Promise(() => {});
		await press('KeyR');
		await tap(h, [200, 100]);
		h.fire(4000);
		await flush();
		const row = marksList(h)[0];
		expect(row?.textContent).toContain('영역만 표시');
		expect(row?.querySelector('[data-mark-act="reselect"]')).not.toBeNull();
		expect(row?.querySelector('[data-mark-act="remove"]')).not.toBeNull();
		// 다시 고르기를 누른 뒤 실제 물체를 누르면 같은 ① 번호의 대상이 교체된다
		row?.querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
		hub.found = { ...bar, name: '글', id: null, data: { text: '제목 원문' }, from: '/title' };
		await tap(h, [220, 110]);
		expect(field(h).value).toBe('①');
		expect(marksList(h)[0]?.textContent).toContain('제목 원문');
		send(h).click();
		await flush();
		expect(hub.sent[0]?.body.target.marks?.[0]?.object).toMatchObject({ name: '글', data: { text: '제목 원문' }, from: '/title' });
	});

	it('화면 가림 중 R을 열면 가림을 풀지 않고 선택 중단 안내를 보인다', async () => {
		const { h } = await present();
		await press('KeyB');
		await press('KeyR');
		expect(h.root.querySelector<HTMLElement>('.ph-cover')?.dataset.color).toBe('black');
		expect(layer(h).hidden).toBe(true);
		expect(coverNote(h)?.hidden).toBe(false);
		expect(coverNote(h)?.textContent).toContain('가림');
		// 가림을 풀면 즉시 다시 가리킬 수 있다
		field(h).blur();
		await press('KeyB');
		expect(h.root.querySelector('.ph-cover')).toBeNull();
		expect(layer(h).hidden).toBe(false);
		expect(coverNote(h)?.hidden).toBe(true);
	});

	it('옮기기는 그리기·글·커서·후보를 그대로 두고 직접 고른 쪽을 유지한다', async () => {
		const { h, hub } = await present();
		hub.foundAll = [bar, thing('선', 200, 100)];
		await press('KeyR');
		const panel = box(h);
		const move = panel.querySelector<HTMLButtonElement>('[data-request-act="move"]');
		if (!move) throw new Error('요청 칸 옮기기 단추 누락');
		expect(move.type).toBe('button');
		await tap(h, [220, 110]);
		field(h).value = '①의 색을 바꿔 줘';
		field(h).setSelectionRange(2, 4);
		const geometry = layer(h).style.cssText;
		panel.style.translate = '12px 3px';
		const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
		move.dispatchEvent(down);
		expect(down.defaultPrevented).toBe(true);
		move.click();
		expect(panel.hasAttribute('data-opposite')).toBe(true);
		expect(panel.style.translate).toBe('');
		expect(document.activeElement).toBe(field(h));
		expect([field(h).value, field(h).selectionStart, field(h).selectionEnd]).toEqual(['①의 색을 바꿔 줘', 2, 4]);
		toggleCollapse(h)?.click();
		expect(panel.hasAttribute('data-summary')).toBe(true);
		expect(firstMark(h).querySelectorAll('.ph-request-candidate')).toHaveLength(2);
		firstMark(h).querySelectorAll<HTMLButtonElement>('.ph-request-candidate')[1].click();
		expect(panel.hasAttribute('data-opposite')).toBe(true);
		toggleCollapse(h)?.click();
		expect(panel.hasAttribute('data-summary')).toBe(false);
		firstMark(h).querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
		move.click();
		expect(panel.hasAttribute('data-opposite')).toBe(false);
		expect(h.root.querySelector<HTMLElement>('.ph-request-reselect')?.hidden).toBe(false);
		await tap(h, [200, 100], [300, 200]);
		expect(field(h).value).toBe('①의 색을 바꿔 줘');
		expect(firstMark(h).dataset.origin).toBe('drag');
		expect(layer(h).style.cssText).toBe(geometry);
		expect(hub.sent).toEqual([]);
	});

	it('펼친 칸을 위로 옮기면 다른 표시의 번호만 가려져도 아래에 둔다', async () => {
		vi.stubGlobal('innerWidth', 320);
		vi.stubGlobal('innerHeight', 640);
		try {
			const { h } = await present();
			await press('KeyR');
			await tap(h, [120, 160], [140, 180]);
			await tap(h, [220, 310], [240, 340]);
			const panel = box(h);
			const opposite = () => panel.hasAttribute('data-opposite');
			expect(panel.hasAttribute('data-collapsed')).toBe(true);
			// 첫 표시의 둘레는 양쪽 모두 피하지만 왼쪽 가장자리에 붙어 번호가 위에 있다.
			vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
				if (this === panel) return new DOMRect(8, opposite() ? 8 : 320, 304, 264);
				if (this.matches('.ph-mark[data-n="1"]')) return new DOMRect(10, 284, 20, 20);
				if (this.matches('.ph-mark[data-n="1"] span')) return new DOMRect(10, 261, 22, 22);
				if (this.matches('.ph-mark')) return new DOMRect(225, 350, 60, 50);
				if (this.matches('.ph-mark span')) return new DOMRect(204, 351, 22, 22);
				return new DOMRect(100, 50, 640, 400);
			});
			toggleCollapse(h)?.click();
			expect(opposite()).toBe(false);
			expect(field(h).value).toBe('① ②');

			// 위쪽 번호를 지워도 입력 중에는 그대로 두고 다음에 펼칠 때 옮긴다.
			field(h).value = '②';
			field(h).dispatchEvent(new Event('input'));
			expect(opposite()).toBe(false);
			toggleCollapse(h)?.click();
			expect(opposite()).toBe(false);
			toggleCollapse(h)?.click();
			expect(opposite()).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('좁은 화면에서는 접힌 막대로 열려 대상을 먼저 찍고 입력칸을 펼치거나 접을 수 있다', async () => {
		const prevWidth = window.innerWidth;
		const prevHeight = window.innerHeight;
		Object.defineProperty(window, 'innerWidth', { configurable: true, value: 844 });
		Object.defineProperty(window, 'innerHeight', { configurable: true, value: 390 });
		try {
			const { h, hub } = await present();
			hub.found = {
				...bar, name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1'
			};
			await press('KeyR');
			expect(box(h).hasAttribute('data-collapsed')).toBe(true);
			expect(name(h)).toBe('1번 슬라이드에 요청');
			await tap(h, [220, 110], [220, 110], { pointerType: 'touch' });
			expect(field(h).value).toBe('①');
			expect(marksList(h)[0]?.textContent).toContain('규칙 30 · 20세대 · 52.7');
			toggleCollapse(h)?.click();
			expect(box(h).hasAttribute('data-collapsed')).toBe(false);
			expect(document.activeElement).toBe(field(h));
			toggleCollapse(h)?.click();
			expect(box(h).hasAttribute('data-collapsed')).toBe(true);
		} finally {
			Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
			Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevHeight });
		}
	});

	it('좁은 화면에서도 말풍선으로 열어 글 쓰기를 누르면 가리키지 않고 글만 남길 수 있다', async () => {
		const prevWidth = window.innerWidth;
		const prevHeight = window.innerHeight;
		Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
		Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
		try {
			const { h, hub } = await present();
			h.root.querySelector<HTMLButtonElement>('button.ph-slide-request')?.click();
			expect(box(h).hasAttribute('data-collapsed')).toBe(true);
			toggleCollapse(h)?.click();
			expect(box(h).hasAttribute('data-collapsed')).toBe(false);
			field(h).value = '여백을 넓혀 줘';
			send(h).click();
			await flush();
			expect(hub.sent[0]?.body).toEqual({ deck: 'demo', target: { segment: 's1' }, text: '여백을 넓혀 줘' });
		} finally {
			Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevWidth });
			Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevHeight });
		}
	});

	it('겹치는 두 계열(0세대)에서 후보를 바꿔 고르면 실제 저장되는 대상과 번호가 함께 바뀐다', async () => {
		const { h, hub } = await present();
		const p21: FoundObject = {
			name: '점', id: '2-1', data: { 범주: '0세대', 계열: '규칙 110', 값: '49.4' }, from: '/values/1/0', named: true,
			rect: { x: 188, y: 415, w: 11, h: 11 }, code: { file: 'hub/src/scenes/chart/Scene.svelte', line: 153, nth: 8, of: 14, by: [] }
		};
		const p11: FoundObject = {
			name: '점', id: '1-1', data: { 범주: '0세대', 계열: '규칙 30', 값: '49.4' }, from: '/values/0/0', named: true,
			rect: { x: 188, y: 415, w: 11, h: 11 }, code: { file: 'hub/src/scenes/chart/Scene.svelte', line: 153, nth: 1, of: 14, by: [] }
		};
		hub.foundAll = [p21, p11];
		await press('KeyR');
		await hover(h, 194, 258);
		expect(aim(h).textContent).toBe('점 2-1 · 규칙 110 · 0세대 · 49.4 · 겹침 2');
		await tap(h, [194, 258]);
		const candidates = [...firstMark(h).querySelectorAll<HTMLButtonElement>('.ph-request-candidate')];
		expect(candidates.map((btn) => [btn.textContent, btn.getAttribute('aria-pressed')])).toEqual([
			['점 2-1 · 규칙 110 · 0세대 · 49.4', 'true'],
			['점 1-1 · 규칙 30 · 0세대 · 49.4', 'false']
		]);
		// 후보를 규칙 30 으로 전환한다
		candidates[1]?.click();
		await flush();
		expect(firstMark(h).querySelector('.ph-request-mark-label')?.textContent).toBe('점 1-1 · 규칙 30 · 0세대 · 49.4');
		// 같은 자리를 한 번 더 누르면 아직 고르지 않은 규칙 110 이 ② 로 붙는다
		await tap(h, [194, 258]);
		expect(field(h).value).toBe('① ②');
		send(h).click();
		await flush();
		expect(hub.sent[0]?.body.target.marks).toEqual([
			{
				n: 1, region: { x: 188, y: 415, w: 11, h: 11 },
				object: { name: '점', id: '1-1', data: { 범주: '0세대', 계열: '규칙 30', 값: '49.4' }, from: '/values/0/0', code: { file: 'hub/src/scenes/chart/Scene.svelte', line: 153, nth: 1, of: 14 } }
			},
			{
				n: 2, region: { x: 188, y: 415, w: 11, h: 11 },
				object: { name: '점', id: '2-1', data: { 범주: '0세대', 계열: '규칙 110', 값: '49.4' }, from: '/values/1/0', code: { file: 'hub/src/scenes/chart/Scene.svelte', line: 153, nth: 8, of: 14 } }
			}
		]);
	});

	it('빈 곳 클릭은 영역만 표시로, 드래그는 영역으로 구분해 보이고 다시 고르기 중 Esc 는 칸을 닫지 않는다', async () => {
		const { h } = await present();
		await press('KeyR');
		await tap(h, [200, 100]);
		await tap(h, [300, 150], [200, 100]);
		expect(marksList(h).map((row) => [row.dataset.origin, row.querySelector('.ph-request-mark-label')?.textContent])).toEqual([
			['fallback', '영역만 표시'],
			['drag', '영역 · 200×100']
		]);
		firstMark(h).querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
		expect(h.root.querySelector<HTMLElement>('.ph-request-reselect')?.hidden).toBe(false);
		await press('Escape', { key: 'Escape' });
		expect(box(h).hidden).toBe(false);
		expect(h.root.querySelector<HTMLElement>('.ph-request-reselect')?.hidden).toBe(true);
	});

	it('흰 가림(W) 중에도 가림을 보호하고, 409 거절 뒤 다시 쓰기에서 글 복사와 다시 고르기가 된다', async () => {
		let copied = '';
		const copyText = async (text: string) => { copied = text; };
		const { h, hub } = await present({ copyText });
		await press('KeyW');
		await press('KeyR');
		expect(h.root.querySelector<HTMLElement>('.ph-cover')?.dataset.color).toBe('white');
		expect(coverNote(h)?.textContent).toContain('흰 화면 가림(W)');
		expect(layer(h).hidden).toBe(true);
		field(h).blur();
		await press('KeyW');
		expect(layer(h).hidden).toBe(false);

		hub.found = bar;
		await tap(h, [220, 110]);
		field(h).value = '① 값을 고쳐 줘';
		const saved = hub.next;
		hub.next = () => refused(409, { message: '차트 순서가 바뀌었습니다.' });
		send(h).click();
		await flush();
		expect(status(h)?.text).toContain('차트 순서가 바뀌었습니다.');
		await act(h, 'rewrite');
		expect(field(h).value).toBe('① 값을 고쳐 줘');
		h.root.querySelector<HTMLButtonElement>('[data-problem-act="copy"]')?.click();
		await flush();
		expect(copied).toContain('① 막대 · value 3');
		expect(JSON.parse(copied.split('\n').at(-1) ?? '')).toEqual({
			workspace: 'draft', deck: 'demo', canvas: { width: 1280, height: 800 }, target: hub.sent[0]?.body.target
		});
		firstMark(h).querySelector<HTMLButtonElement>('[data-mark-act="reselect"]')?.click();
		hub.found = thing('선', 400, 200);
		await tap(h, [300, 150]);
		hub.next = saved;
		send(h).click();
		await flush();
		expect(hub.sent[1]?.body.target.marks?.[0]?.object?.name).toBe('선');
	});

	it('읽기 전용 발표에서 물체 없이 영역만 그어도 실험과 멈춤점, 덱 좌표를 함께 복사한다', async () => {
		let copied = '';
		const { h, hub } = await present({ at: 1, copyText: async (text) => { copied = text; } });
		hub.access = { writable: false, held: false };
		await press('KeyR');
		await tap(h, [200, 100], [280, 125]);
		h.root.querySelector<HTMLButtonElement>('[data-access-act="copy"]')?.click();
		await flush();
		expect(copied).toContain('① 영역 · 160×50');
		expect(copied).not.toMatch(/\/api\/|\/events|요청을 기다렸다가/);
		expect(JSON.parse(copied.split('\n').at(-1) ?? '')).toEqual({
			workspace: 'draft', deck: 'demo', canvas: { width: 1280, height: 800 },
			target: { segment: 's1', beat: 0.5, marks: [{ n: 1, region: { x: 200, y: 100, w: 160, h: 50 } }] }
		});
		expect(hub.sent).toEqual([]);
	});

	it('읽기 전용과 저장 전 사본(?copy=)은 진입 시점에 표기하고, 대상 설명을 포함해 복사할 수 있게 한다', async () => {
		const copyText = vi.fn(async () => {});
		const { h, hub } = await present({ copyText });
		hub.access = { writable: false, held: false };
		hub.found = bar;
		await press('KeyR');
		await flush();
		const banner = h.root.querySelector<HTMLElement>('.ph-request-access');
		expect([banner?.hidden, banner?.dataset.kind, send(h).disabled]).toEqual([false, 'readonly', true]);
		expect(banner?.textContent).toContain('읽기 전용');
		await tap(h, [220, 110]);
		field(h).value = '① 색을 바꿔 줘';
		banner?.querySelector<HTMLButtonElement>('[data-access-act="copy"]')?.click();
		await flush();
		expect(copyText).toHaveBeenCalledWith(expect.stringContaining('① 막대 · value 3'));
		expect(copyText).toHaveBeenCalledWith(expect.stringContaining('① 색을 바꿔 줘'));
		send(h).click();
		await flush();
		expect(hub.sent).toEqual([]);
		h.close();

		const copyRun = await present({ copyText, copy: true });
		await press('KeyR');
		const copyBanner = copyRun.h.root.querySelector<HTMLElement>('.ph-request-access');
		expect([copyBanner?.hidden, copyBanner?.dataset.kind, send(copyRun.h).disabled]).toEqual([false, 'copy', false]);
		expect(copyBanner?.textContent).toContain('저장 전 사본');
	});

	it('422 대상 거절 뒤 다시 쓰기에서도 원래 글과 번호별 대상이 지워지지 않고 그대로 복원된다', async () => {
		const copyText = vi.fn(async () => {});
		const { h, hub } = await present({ copyText });
		hub.found = {
			...bar, name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1'
		};
		await press('KeyR');
		await tap(h, [220, 110]);
		field(h).value = '① 20세대 값을 키워 줘';
		hub.next = () => refused(422, {
			message: '요청과 대상을 확인하세요.',
			issues: [{ path: '/target/marks/0/object', rule: 'request-target', message: '① 대상이 저장된 덱과 다릅니다.' }]
		});
		send(h).click();
		await flush();
		await act(h, 'rewrite');
		expect(field(h).value).toBe('① 20세대 값을 키워 줘');
		expect(marksList(h)[0]?.textContent).toContain('점 1-2 · 규칙 30 · 20세대 · 52.7');
		expect(problem(h)).toContain('글은 그대로 남아 있습니다');
	});
});
