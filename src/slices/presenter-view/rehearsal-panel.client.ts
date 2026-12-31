import type { PresenterDeck } from './boot.model.ts';
import { markedAt, type MarkBook, type markTarget } from './marks.client.ts';
import { button, element } from './parts.client.ts';
import { rehearsalRecords, sceneName } from './rehearsal-records.client.ts';
import { openRehearsalTime, type RehearsalPoint } from './rehearsal-time.client.ts';
import { repeatRange } from './rehearsal-time.wire.ts';
import { clockText } from './timer.client.ts';

type Options = {
	timer: HTMLElement;
	notesBox: HTMLElement;
	nav: HTMLElement;
	now(): number;
	clearNumber(): void;
	go(at: number): void;
};

const MOVE_WAIT = 5000;
const failed = '시작 장면으로 이동했는지 확인하지 못했습니다. 반복할 장면을 다시 선택하세요.';
const put = (node: HTMLElement, text: string) => {
	if (node.textContent !== text) node.textContent = text;
};

function goalFields(doc: Document, points: RehearsalPoint[]) {
	const box = element(doc, 'details', 'ph-rehearsal-section');
	box.append(element(doc, 'summary', '', '구간별 목표 설정'));
	box.append(element(doc, 'p', 'ph-rehearsal-help', '슬라이드마다 첫 진행의 목표를 초 단위로 적으세요. 비워 두면 비교에서 뺍니다.'));
	const grid = element(doc, 'div', 'ph-rehearsal-goals');
	const fields = new Map<string, HTMLInputElement>();
	for (const { segment, segmentId, beat, page } of points) {
		if (beat !== 0) continue;
		const label = element(doc, 'label', '', String(page ?? segment + 1));
		const input = element(doc, 'input', '');
		input.setAttribute('aria-label', `슬라이드 ${page ?? segment + 1} 목표 시간(초)`);
		input.inputMode = 'numeric';
		input.autocomplete = 'off';
		input.pattern = '[1-9][0-9]{0,5}';
		input.title = '1초부터 999999초까지 정수로 입력하세요.';
		input.addEventListener('focusin', () => input.scrollIntoView({ block: 'nearest' }));
		label.append(input, '초');
		grid.append(label);
		fields.set(segmentId, input);
	}
	box.append(grid);
	const read = () => {
		const goals = new Map<string, number>();
		for (const [id, field] of fields) {
			if (!field.validity.valid) {
				box.open = true;
				field.focus();
				field.reportValidity();
				return null;
			}
			if (field.value) goals.set(id, Number(field.value) * 1000);
		}
		return goals;
	};
	return { box, read };
}

/** 메모 목록을 읽는 동안은 계속 잰다. 노트 편집·저장 확인·요청 작성이 겹치면 모두 닫힌 뒤에만 다시 잰다. */
function watchEditors({ notesBox, nav }: Options, edit: (open: boolean) => void) {
	const memo = nav.querySelector('.ph-mark-panel');
	const review = nav.closest('.ph-presenter')?.querySelector('.ph-review');
	const update = () => edit(notesBox.hasAttribute('data-editing') || notesBox.hasAttribute('data-composing') || !!memo?.matches('[open]:has(textarea)')
		|| !!review?.hasAttribute('data-composing'));
	const watch = new MutationObserver(update);
	watch.observe(notesBox, { attributeFilter: ['data-editing', 'data-composing'] });
	if (memo) watch.observe(memo, { attributeFilter: ['open'], childList: true, subtree: true });
	if (review) watch.observe(review, { attributeFilter: ['data-composing'] });
	update();
	return () => watch.disconnect();
}

export function createRehearsal(deck: PresenterDeck, book: MarkBook, o: Options) {
	const doc = o.timer.ownerDocument;
	const win = doc.defaultView;
	const points = deck.stops.flatMap((stop, at) => stop.anchor ? [{
		at, segment: stop.segment.value, ...(stop.page && { page: stop.page.value }), beat: stop.beat.value, segmentId: stop.anchor.id, progress: stop.anchor.progress
	}] : []);
	if (!win || points.length !== deck.stops.length) return null;
	const time = openRehearsalTime(win, book.scope, points, o.now);
	if (!time) return null;
	const trigger = button(doc, 'ph-rehearsal', '연습');
	trigger.setAttribute('aria-haspopup', 'dialog');
	o.timer.after(trigger);
	const panel = element(doc, 'dialog', 'ph-rehearsal-panel');
	const head = element(doc, 'div', 'ph-rehearsal-row');
	const title = element(doc, 'h2', '', '발표 연습');
	title.id = 'ph-rehearsal-title';
	panel.setAttribute('aria-labelledby', title.id);
	const past = button(doc, '', '지난 연습');
	const back = button(doc, '', '연습으로 돌아가기');
	const close = button(doc, '', '닫기');
	head.append(title, past, back, close);
	const body = element(doc, 'div', 'ph-rehearsal-body');
	panel.append(head, body);
	o.timer.parentElement?.append(panel);
	const home = element(doc, 'div', '');
	const controls = element(doc, 'div', 'ph-rehearsal-row');
	const reading = element(doc, 'strong', 'ph-rehearsal-reading');
	const start = button(doc, 'ph-rehearsal-primary', '연습 시작');
	const pause = button(doc, '', '일시정지');
	const finish = button(doc, 'ph-rehearsal-primary', '회차 마무리');
	controls.append(reading, start, pause, finish);
	const issue = element(doc, 'p', 'ph-rehearsal-issue');
	issue.setAttribute('role', 'status');
	const help = element(doc, 'p', 'ph-rehearsal-help', '말한 시간만 따로 잽니다. 메모와 노트를 고치거나 연습을 멈춰도 발표 시계는 그대로 갑니다.');
	const warning = element(doc, 'p', 'ph-rehearsal-help', '회차를 마치면 이 브라우저에 저장합니다. 그 전에 새로고침하거나 창을 닫으면 기록이 사라집니다.');
	const goals = goalFields(doc, points);
	const retry = element(doc, 'section', 'ph-rehearsal-section');
	const choose = element(doc, 'select', '');
	choose.setAttribute('aria-label', '반복할 장면');
	const here = element(doc, 'option', '', '지금 장면');
	here.value = '';
	const rangeText = element(doc, 'p', 'ph-rehearsal-help');
	const actions = element(doc, 'div', 'ph-rehearsal-row');
	const repeat = button(doc, '', '앞 장면부터 다시');
	const end = button(doc, '', '반복 종료');
	actions.append(repeat, end);
	retry.append(element(doc, 'h3', '', '구간 반복'), choose, rangeText, actions);
	const renew = element(doc, 'details', 'ph-rehearsal-section');
	const renewLabel = element(doc, 'summary', '', '수정본 열기 안내');
	renew.append(renewLabel,
		element(doc, 'p', 'ph-rehearsal-help', '수정본을 열려면 먼저 연습 회차를 마치세요.'),
		element(doc, 'p', 'ph-rehearsal-help', '발표 화면에 ‘수정됨’ 알림이 뜨면 슬라이드 번호와 답변을 확인하고 그 화면에서 U를 누르세요.'),
		element(doc, 'p', 'ph-rehearsal-help', '발표자 창에서 보낸 요청은 발표 화면에 알림이 뜨지 않습니다. 답변과 덱 변경을 확인한 뒤 발표 화면을 새로고침하세요.'),
		element(doc, 'p', 'ph-rehearsal-help', '보던 자리에서 수정본이 열리면 발표자 창도 새로고침하세요. 전체화면이 풀립니다. 발표 화면에서 F로 다시 켜세요.'));
	renew.hidden = book.scope.baked || new URL(deck.frame.href).searchParams.has('copy');
	home.append(controls, issue, help, goals.box, retry, warning, renew);

	let point: RehearsalPoint | null = null;
	let blocked = false;
	let waiting: { until: number; first: number } | null = null;
	let problem = '';
	let looping = false;
	let stored = '';
	let byPointer = false;
	let lastLabel = '';
	const target = () => choose.selectedIndex === -1 ? null : choose.value ? points[Number(choose.value)] : point;
	const choices = (opening = false) => {
		const previous = choose.value;
		const active = time.status()?.active;
		const marked = new Set(book.list().map((item) => markedAt(deck, book.scope, item)));
		const options = points.filter((p) => marked.has(p.at) || p.at === active?.target).map((p) => {
			const option = element(doc, 'option', '', (marked.has(p.at) ? '표시 · ' : '반복 중 · ') + sceneName(p));
			option.value = String(p.at);
			return option;
		});
		choose.replaceChildren(here, ...options);
		choose.value = opening ? active ? String(active.target) : '' : previous;
	};
	const cancelMove = () => {
		time.endRepeat();
		waiting = null;
		problem = failed;
	};
	const expire = () => {
		if (waiting && o.now() >= waiting.until) cancelMove();
	};
	const draw = () => {
		expire();
		const run = time.status();
		const state = !run ? '연습' : !run.connected ? '끊김' : run.paused ? '멈춤' : run.editing ? '편집' :
			run.pending ? '이동 중' : problem ? '이동 실패' : run.active ? '반복' : '연습';
		const text = run ? state + ' ' + clockText(run.spokenMs) : state;
		if (text !== lastLabel) {
			lastLabel = text;
			put(trigger, text);
			if (state !== '연습') trigger.setAttribute('aria-label', '연습 · ' + text);
			else trigger.removeAttribute('aria-label');
			trigger.toggleAttribute('data-running', !!run);
			trigger.toggleAttribute('data-held', !!run && (!run.connected || run.paused || run.editing || !!problem));
			trigger.title = problem || (run ? '연습에서 말한 시간 · ' + text : '연습 시작과 지난 회차');
		}
		if (!panel.open || !home.isConnected) return;
		put(reading, run ? text : '새 회차');
		start.hidden = goals.box.hidden = help.hidden = !!run;
		start.disabled = !point || looping;
		pause.hidden = finish.hidden = retry.hidden = !run;
		put(pause, run?.paused ? '계속' : '일시정지');
		put(issue, looping ? '연습하려면 발표 화면에서 X로 자동 반복을 끝내세요.' : !point ? '발표 화면과 연결해 지금 장면을 확인하세요.' : problem || stored);
		if (!run) return;
		put(here, point ? '지금 · ' + sceneName(point) : '지금 장면');
		const chosen = target();
		repeat.disabled = !chosen || !point || run.paused || run.editing || !!run.pending || blocked;
		end.hidden = !run.pending && !run.active;
		const info = !chosen ? '다시 말할 장면을 선택하세요.' : blocked ? '가린 화면을 보이거나 장면을 불러온 뒤 반복할 수 있습니다.' :
			run.paused || run.editing ? '일시정지나 편집을 마친 뒤 반복할 수 있습니다.' :
			run.active?.target === chosen.at && run.active.last === point?.at ?
				'반복 구간의 마지막 장면입니다. 같은 구간을 다시 말하거나 반복을 종료하세요.' : rangeHelp(chosen);
		put(rangeText, info);
	};
	function rangeHelp(chosen: RehearsalPoint) {
		const { first, last } = repeatRange(chosen.at, points.length);
		const from = sceneName(points[first]);
		if (first === last) return from + '을 다시 말한 뒤 반복을 종료하세요.';
		return `청중 화면도 ${from}부터 시작합니다. ${sceneName(points[last])}까지 직접 넘기세요. 범위를 벗어나면 반복이 끝납니다.`;
	}
	const showHome = (opening = false) => {
		title.textContent = '발표 연습';
		past.hidden = false;
		back.hidden = true;
		const rows = time.history();
		stored = time.unreadable() ? '저장소를 읽을 수 없어 이 창에만 보관합니다. 새로고침하거나 창을 닫으면 사라집니다.' :
			rows.some((row) => time.temporary(row.id)) ? '이 창에만 보관한 회차가 있습니다.' : '';
		put(past, `지난 연습 ${rows.length}회`);
		warning.hidden = time.unreadable();
		choices(opening);
		body.replaceChildren(home);
		draw();
		body.scrollTop = 0;
	};
	const showRecords = (id?: string) => {
		title.textContent = '지난 연습';
		past.hidden = true;
		back.hidden = false;
		const { box, first } = rehearsalRecords(doc, time, book.scope.revision, id);
		body.replaceChildren(box);
		body.scrollTop = 0;
		(id ? first : back).focus({ preventScroll: true });
	};
	const hide = () => {
		panel.close();
		if (byPointer) trigger.blur();
		else trigger.focus({ preventScroll: true });
	};
	const warn = (event: BeforeUnloadEvent) => event.preventDefault();
	trigger.addEventListener('click', (event) => {
		o.clearNumber();
		byPointer = event.detail > 0;
		panel.showModal();
		showHome(true);
		(start.hidden ? pause : start.disabled ? close : start).focus({ preventScroll: true });
	});
	close.addEventListener('click', hide);
	panel.addEventListener('cancel', (event) => {
		event.preventDefault();
		hide();
	});
	panel.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
		if (event.key === 'Enter' && event.repeat && event.target instanceof HTMLButtonElement) event.preventDefault();
	});
	start.addEventListener('click', () => {
		const values = goals.read();
		if (looping || !point || !values || !time.start(values)) return;
		win.addEventListener('beforeunload', warn);
		goals.box.open = false;
		choose.value = '';
		draw();
		hide();
	});
	pause.addEventListener('click', () => {
		const run = time.status();
		if (!run) return;
		time.pause(!run.paused);
		draw();
		hide();
	});
	finish.addEventListener('click', () => {
		const done = time.finish();
		if (!done) return;
		win.removeEventListener('beforeunload', warn);
		waiting = null;
		problem = '';
		showRecords(done.id);
		draw();
	});
	choose.addEventListener('change', draw);
	repeat.addEventListener('click', () => {
		const chosen = target();
		if (!point || !chosen || repeat.disabled) return;
		const range = time.repeat(chosen);
		if (!range) return;
		problem = '';
		hide();
		if (range.first === point.at) {
			// 이미 확인한 첫 장면에서 시작한다. 같은 자리로 이동 명령을 보내면 재생 중인 그림이 끊긴다.
			time.receive(point);
		} else {
			waiting = { until: o.now() + MOVE_WAIT, first: range.first };
			o.go(range.first);
		}
		draw();
	});
	end.addEventListener('click', () => {
		waiting = null;
		time.endRepeat();
		draw();
		hide();
	});
	past.addEventListener('click', () => showRecords());
	back.addEventListener('click', () => {
		showHome();
		past.focus();
	});
	const unwatch = watchEditors(o, (open) => { time.edit(open); draw(); });
	const unsubscribe = book.subscribe(() => {
		if (panel.open && home.isConnected) { choices(); draw(); }
	});
	return {
		draw,
		status: time.status,
		receive(place: ReturnType<typeof markTarget>, covered: boolean, loading: boolean, rejected: boolean, repeats: boolean) {
			looping = repeats;
			expire();
			point = place?.target ?? null;
			blocked = covered || loading;
			if (waiting && (covered || rejected || !point)) cancelMove();
			time.receive(point);
			if (waiting && !time.status()?.pending) {
				if (point?.at !== waiting.first) cancelMove();
				else waiting = null;
			}
			draw();
		},
		changed(different: boolean) {
			put(renewLabel, different ? '덱이 바뀌었습니다 · 수정본 열기 안내' : '수정본 열기 안내');
			if (different) renew.open = true;
		},
		stop() {
			win.removeEventListener('beforeunload', warn);
			unwatch();
			unsubscribe();
			panel.remove();
			trigger.remove();
		}
	};
}
