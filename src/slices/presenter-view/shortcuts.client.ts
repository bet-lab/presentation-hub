import { button, element, setTool } from './parts.client.ts';

/** 편집기의 발표 준비와 발표자 보기에서 함께 안내한다. */
export const presentationKeys = { presenter: 'P', fullscreen: 'F', enter: 'F5', help: '?' };

export function createShortcuts(main: HTMLElement, tools: HTMLElement, requests: boolean, marks: boolean) {
	const doc = main.ownerDocument;
	const trigger = button(doc, 'ph-shortcuts', '');
	const keys = presentationKeys;
	setTool(trigger, '단축키', keys.help);
	trigger.setAttribute('aria-keyshortcuts', keys.help);
	trigger.setAttribute('aria-haspopup', 'dialog');
	const narrow = doc.defaultView?.matchMedia?.('(width <= 48rem)');
	const arrange = () => {
		if (narrow?.matches) trigger.remove();
		else tools.append(trigger);
	};
	arrange();
	narrow?.addEventListener('change', arrange);

	const panel = element(doc, 'dialog', 'ph-key-panel');
	panel.setAttribute('aria-label', '단축키');
	panel.setAttribute('closedby', 'any');
	const head = element(doc, 'header', '');
	const close = button(doc, '', '닫기');
	head.append(element(doc, 'h2', '', '발표 단축키'), close);
	const table = element(doc, 'table', '');
	table.setAttribute('aria-label', '발표 단축키');
	const labels = table.createTHead().insertRow();
	for (const text of ['동작', '발표 화면', '발표자 보기']) {
		const heading = element(doc, 'th', '', text);
		heading.scope = 'col';
		labels.append(heading);
	}
	const body = table.createTBody();
	const row = (name: string, stage: string, view = stage) => {
		const line = body.insertRow();
		const heading = element(doc, 'th', '', name);
		heading.scope = 'row';
		line.append(heading);
		for (const key of stage === view ? [stage] : [stage, view]) {
			const cell = line.insertCell();
			if (stage === view) cell.colSpan = 2;
			cell.textContent = key || '–';
		}
	};
	row('다음 장면', '→  ↓  Space  PageDown');
	row('이전 장면', '←  ↑  PageUp');
	row('처음 · 마지막', 'Home · End');
	row('번호로 가기', '쪽 번호 + Enter');
	row('검게 · 희게 가리기', 'B 또는 .  ·  W');
	row('확대 · 원래 크기', 'Z');
	row('자동 반복 중 일시정지 · 끝내기', 'K · X');
	row('레이저 포인터 · 펜', 'L · D');
	row('펜을 켜고 마지막 선 · 전체 지우기', 'E · C');
	row('발표자 보기 열기', keys.presenter, '');
	row('전체화면 켜기 · 끄기', keys.fullscreen, '');
	row('전체화면 켜기', keys.enter, '');
	row('단추 숨기기 · 보이기', 'H', '');
	if (requests) {
		row('요청 남기기', 'R', '');
		row('새 내용 보기', 'U', '');
	}
	row('전체 보기', '', 'O');
	if (marks) row('표시 · 개인 메모', '', 'M · R');
	row('노트 내려 읽기 · 올리기', '', 'Shift + ↓ / ↑');
	row('노트 글자 키우기 · 줄이기', '', '+ · −');
	row('단축키', '', keys.help);
	panel.append(head, table);
	main.append(panel);
	let previous: HTMLElement | null = null;
	const toggle = () => {
		if (panel.open) return panel.close();
		previous = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
		panel.showModal();
	};
	trigger.addEventListener('click', (event) => {
		// 마우스로 눌렀으면 단추에 초점을 남기지 않는다. 닫은 뒤의 스페이스는 다음 장면의 것이다
		if (event.detail > 0) trigger.blur();
		toggle();
	});
	close.addEventListener('click', () => panel.close());
	panel.addEventListener('close', () => previous?.focus({ preventScroll: true }));
	return { toggle, stop: () => narrow?.removeEventListener('change', arrange) };
}
