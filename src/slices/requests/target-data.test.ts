/** 실제 요청 상세에서 같은 번호를 읽고 열 수 있는지, 참고를 고칠 위치로 오인하지 않는지 본다. */
import { expect, it, onTestFinished } from 'vitest';
import { showTarget } from './pin-harness.svelte.ts';
import type { RequestTargetJson } from './request.wire.ts';

function show(target: RequestTargetJson, historical = false) {
	const { root, close } = showTarget(target, historical);
	onTestFinished(close);
	return root;
}

it('그림이 달라지면 저장한 값 앞에 요청 당시 기록임을 밝힌다', () => {
	const target = { segment: 'chart', marks: [{ n: 1, region: { x: 14, y: 63, w: 10, h: 10 },
		object: { name: '점', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' } } }] };
	const old = show(target, true);
	expect(old.querySelector('[data-target-data]')?.firstElementChild?.textContent).toBe('요청 당시 가리킨 항목');
	expect(old.querySelector('[data-pin-mark]')?.textContent).toContain('① 규칙 30 · 20세대 · 52.7');
	expect(show(target).textContent).not.toContain('요청 당시');
});

it('실험의 번호만 이동하고 두 그림의 원본, 값, 그린 줄과 호출한 줄을 각자 읽는다', () => {
	const region = { x: 14, y: 63, w: 10, h: 10 };
	const code = { file: 'hub/src/scenes/chart/Scene.svelte', line: 89, by: [{ file: 'scenes/bars/Scene.svelte', line: 5 }] };
	const object = { name: '점', from: '/values/0/1', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' }, code };
	const root = show({
		segment: 'density', marks: [{ n: 1, region, object }],
		reference: { segment: 'density', revision: 'a'.repeat(40), canvas: { w: 1280, h: 720 }, beat: 0.5,
			marks: [{ n: 2, region, object: { name: '글', from: '/title', data: { text: '이전 제목' } } }] }
	});
	expect(root.querySelectorAll('a')).toHaveLength(1);
	expect(root.querySelector('a')?.getAttribute('href')).toBe('?mark=1');
	expect(root.querySelector('a')?.textContent).toContain('① 규칙 30 · 20세대 · 52.7');
	for (const value of ['props/values/0/1', 'chart/Scene.svelte 89번째 줄', 'bars/Scene.svelte 5번째 줄', '왼쪽 14px']) {
		expect(root.querySelector('[data-pin-mark="1"]')?.textContent).toContain(value);
	}
	expect(root.textContent).toContain('라이브 · 참고만');
	expect(root.textContent).toContain('진행도 50%');
	expect(root.querySelector('[data-pin-mark="2"]')?.textContent).toContain('이전 제목');
});

it('PDF와 캡처는 선택 당시의 쪽과 원본에 대한 백분율을 보인다', () => {
	for (const [picture, label] of [['page:4:/image', '4쪽'], ['capture:1:/screen', '캡처 2']]) {
		const root = show({ item: 'paper', focus: { canvas: { w: 1, h: 1 }, picture,
			marks: [{ n: 1, region: { x: 0.2, y: 0.05, w: 0.115, h: 0.04 } }] } });
		expect(root.textContent).toContain(label);
		expect(root.textContent).toContain('① 영역만 표시');
		expect(root.textContent).toContain('왼쪽 20% · 위 5% · 11.5% × 4%');
		expect(root.textContent).not.toContain(picture);
	}
});

it('두 번호의 식별값과 링크는 바로 보이고 좌표·원본·코드는 각자 펼친다', async () => {
	const region = { x: 20, y: 60, w: 140, h: 50 };
	const code = { file: 'hub/src/scenes/table/Scene.svelte', line: 27 };
	const root = show({ segment: 'rows', marks: [
		{ n: 1, region, object: { name: '셀', from: '/rows/0/1', data: { 행: '첫째', 열: '수량', text: '20개' }, code } },
		{ n: 2, region, object: { name: '셀', from: '/rows/1/1', data: { 행: '둘째', 열: '수량', text: '20개' }, code } }
	] });
	const links = [...root.querySelectorAll('a')];
	expect(links.map((a) => a.textContent)).toEqual(['① 셀 · 첫째 · 수량 · 20개', '② 셀 · 둘째 · 수량 · 20개']);
	expect(links.map((a) => a.getAttribute('href'))).toEqual(['?mark=1', '?mark=2']);
	expect(links.every((a) => !a.closest('[hidden]'))).toBe(true);
	const panels = [...root.querySelectorAll<HTMLElement>('[data-pin-details]')];
	const toggles = [...root.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')];
	expect(panels).toHaveLength(2);
	expect(toggles.map((button) => button.getAttribute('aria-controls'))).toEqual(panels.map((panel) => panel.id));
	expect(panels.map((panel) => panel.hidden)).toEqual([true, true]);
	for (const index of [0, 1]) {
		toggles[index].click();
		await Promise.resolve();
		expect(toggles[index].getAttribute('aria-expanded')).toBe('true');
		expect(panels[index].hidden).toBe(false);
		expect(panels[index].textContent).toContain('왼쪽 20px');
		expect(panels[index].textContent).toContain('props/rows/' + index + '/1');
		expect(panels[index].textContent).toContain('table/Scene.svelte 27번째 줄');
		expect(panels[1 - index].hidden).toBe(index === 0);
	}
	toggles[0].click();
	await Promise.resolve();
	expect(panels.map((panel) => panel.hidden)).toEqual([true, false]);
});

it('기존 단일 영역과 물체는 처음부터 좌표와 자료를 보인다', () => {
	const root = show({ segment: 'title', region: { x: 15, y: 20, w: 100, h: 80 },
		object: { name: '제목', from: '/title', data: { text: '고칠 문구' } } });
	expect(root.querySelector('[aria-expanded],[hidden]')).toBeNull();
	expect(root.textContent).toContain('왼쪽 15px');
	expect(root.textContent).toContain('고칠 문구');
	expect(root.textContent).toContain('props/title');
});
