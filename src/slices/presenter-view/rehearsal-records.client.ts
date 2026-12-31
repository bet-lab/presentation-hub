import { button, element } from './parts.client.ts';
import { rehearsalSegments, rehearsalTotals, type openRehearsalTime, type RehearsalPoint, type RehearsalRun } from './rehearsal-time.client.ts';
import { clockText } from './timer.client.ts';

type Time = NonNullable<ReturnType<typeof openRehearsalTime>>;
const when = new Intl.DateTimeFormat('ko', { dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' });
const duration = (ms: number) => ms > 0 && ms < 1000 ? '1초 미만' : clockText(ms);
function comparison(cells: HTMLTableRowElement, name: '목표' | '직전', first: number, base: number | null) {
	const cell = cells.insertCell();
	if (!first || base === null) cell.textContent = '—';
	else {
		// 표에서 읽은 두 시각을 뺀 값과 일치하도록, 초 단위로 표시한 뒤 차이를 구한다.
		const delta = Math.floor(first / 1000) - Math.floor(base / 1000);
		if (delta === 0) cell.textContent = '같음';
		else {
			const sign = delta < 0 ? '−' : '+';
			const change = delta < 0 ? '단축' : name === '목표' ? '초과' : '증가';
			cell.dataset.change = delta < 0 ? 'shorter' : 'longer';
			cell.append(sign + clockText(Math.abs(delta) * 1000), ' ', change);
		}
	}
	if (base !== null) cell.append(element(cells.ownerDocument, 'small', '', name + ' ' + duration(base)));
}

export const sceneName = (point: RehearsalPoint) => `슬라이드 ${point.page ?? point.segment + 1} · 장면 ${point.beat + 1}`;

/** 선택한 회차의 바로 전 기록과 비교한다. 표에 있는 번호는 이 회차의 번호로, 지금 발표의 이동 단추로 쓰지 않는다. */
function summary(doc: Document, run: RehearsalRun, previous?: RehearsalRun) {
	const totals = rehearsalTotals(run);
	const metrics = element(doc, 'dl', 'ph-rehearsal-metrics');
	const metric = (name: string, ms: number, interruption = false) => {
		const pair = element(doc, 'div', interruption ? 'ph-rehearsal-interruption' : '');
		pair.append(element(doc, 'dt', '', name), element(doc, 'dd', '', duration(ms)));
		metrics.append(pair);
	};
	metric('첫 진행', totals.firstMs);
	metric('되풀이', totals.retryMs + totals.repeatMs);
	metric('전체 경과', totals.elapsedMs);
	metric('편집', totals.editingMs, true);
	metric('직접 정지', totals.pausedMs, true);
	metric('연결 끊김', totals.disconnectedMs, true);

	const attempts = element(doc, 'details', 'ph-rehearsal-section');
	const heading = `구간 반복 ${run.repeats.length}회 · ${duration(totals.repeatMs)}`;
	attempts.append(element(doc, 'summary', '', heading));
	if (totals.retryMs) attempts.append(element(doc, 'p', '', `직접 돌아가 말한 ${duration(totals.retryMs)}도 되풀이에 포함합니다.`));
	const list = element(doc, 'ol', 'ph-rehearsal-list');
	for (const repeat of run.repeats) {
		const item = element(doc, 'li', '');
		item.append(element(doc, 'span', '', sceneName(run.stops[repeat.target])), element(doc, 'strong', '', duration(repeat.ms)));
		list.append(item);
	}
	attempts.hidden = !totals.retryMs && !run.repeats.length;
	attempts.append(list);

	const sections = element(doc, 'section', 'ph-rehearsal-section');
	sections.append(element(doc, 'h3', '', '슬라이드별 시간'));
	const help = previous ? '첫 진행을 목표와 직전 회차에 견줍니다. 같은 장면을 말한 구간만 비교합니다.' :
		'첫 진행을 구간별 목표에 견줍니다. 비교할 이전 회차가 없습니다.';
	sections.append(element(doc, 'p', 'ph-rehearsal-help', help));
	const table = element(doc, 'table', 'ph-rehearsal-table');
	const head = table.createTHead().insertRow();
	const columns = ['번호', '첫 진행', '되풀이', '목표 대비'];
	if (previous) columns.push('직전 대비');
	for (const title of columns) {
		const cell = element(doc, 'th', '', title);
		cell.scope = 'col';
		head.append(cell);
	}
	const body = table.createTBody();
	for (const row of rehearsalSegments(run, previous)) {
		if (!row.goalMs && !row.firstMs && !row.retryMs && !row.repeatMs) continue;
		const cells = body.insertRow();
		const label = element(doc, 'th', '', String(row.page ?? row.segment + 1));
		label.scope = 'row';
		cells.append(label);
		cells.insertCell().textContent = row.firstMs ? duration(row.firstMs) : '—';
		cells.insertCell().textContent = duration(row.retryMs + row.repeatMs);
		comparison(cells, '목표', row.firstMs, row.goalMs);
		if (previous) comparison(cells, '직전', row.firstMs, row.previousMs);
	}
	sections.append(body.rows.length ? table : element(doc, 'p', '', '말한 시간이 없습니다.'));
	return [metrics, attempts, sections];
}

/** 조회와 삭제에는 발표 명령도 현재 회차를 제어할 함수도 주지 않는다. */
export function rehearsalRecords(
	doc: Document, time: Pick<Time, 'history' | 'temporary' | 'remove' | 'unreadable'>, revision: string, selected?: string
) {
	const box = element(doc, 'div', 'ph-rehearsal-records');
	const picker = element(doc, 'select', '');
	picker.setAttribute('aria-label', '완료한 회차');
	const message = element(doc, 'p', 'ph-rehearsal-issue');
	message.setAttribute('role', 'status');
	const result = element(doc, 'div', '');
	const actions = element(doc, 'div', 'ph-rehearsal-row');
	const remove = button(doc, '', '이 회차 삭제');
	const cancel = button(doc, '', '취소');
	const confirm = button(doc, 'ph-rehearsal-delete', '삭제');
	box.append(picker, message, result, actions);
	let rows: RehearsalRun[] = [];

	const show = () => {
		const index = picker.selectedIndex;
		const run = rows[index];
		picker.hidden = !run;
		actions.replaceChildren();
		result.replaceChildren();
		message.textContent = time.unreadable() ? '저장된 기록을 읽을 수 없습니다. 브라우저 저장 설정을 확인하세요.' : '';
		if (!run) {
			if (!time.unreadable()) message.textContent = '마친 연습이 없습니다.';
			return;
		}
		if (time.temporary(run.id)) message.textContent = '이 창에만 보관한 회차입니다. 새로고침하거나 창을 닫으면 사라집니다.';
		result.append(...summary(doc, run, rows[index + 1]));
		actions.append(remove);
	};
	const refresh = () => {
		rows = time.history();
		picker.replaceChildren(...rows.map((row) => {
			const other = row.revision !== revision ? ' · 다른 판' : '';
			const { firstMs } = rehearsalTotals(row);
			const option = element(doc, 'option', '', when.format(row.startedAt) + other + ' · 첫 진행 ' + duration(firstMs));
			option.value = row.id;
			return option;
		}));
		if (rows.some((row) => row.id === selected) && selected) picker.value = selected;
		show();
	};
	picker.addEventListener('change', show);
	remove.addEventListener('click', () => {
		actions.replaceChildren(element(doc, 'p', '', '이 회차를 삭제하면 되돌릴 수 없습니다.'), cancel, confirm);
		cancel.focus();
	});
	cancel.addEventListener('click', () => {
		show();
		remove.focus();
	});
	confirm.addEventListener('click', () => {
		const removed = time.remove(picker.value);
		refresh();
		if (!removed) message.textContent = '삭제를 확인하지 못했습니다. 다른 창의 변경이나 저장 설정을 확인하세요.';
		(picker.hidden ? message : picker).focus();
	});
	message.tabIndex = -1;
	refresh();
	return { box, first: picker.hidden ? message : picker };
}
