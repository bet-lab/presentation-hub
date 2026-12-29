/**
 * 발표 화면의 요청 탭. 맨 위에 적는 칸이 놓일 자리를 두고, 그 아래에 이 덱에 남은 요청을 슬라이드로 묶어 보인다. 줄에서 하는 일은 부르는
 * 쪽이 request-rows 에 넘긴다. 목록은 다른 창과 에이전트가 바꿀 때마다 다시 그리므로, 바뀐 줄만 갈아 끼워 누르던 단추와 고치던 글을 지킨다.
 */
import type { RequestRow, RowsView } from './request-rows.client.ts';
import { linked } from './request-status.client.ts';
import { isReopened, type SpotJson } from './slide-request.wire.ts';

/** 목록에 보일 것 */
export type ListView = RowsView & {
	/** 허브에 보내고 답을 기다리는 요청 */
	readonly sending: readonly { readonly spot: SpotJson; readonly text: string }[];
	/** 지금 보는 슬라이드. 덱을 아직 열지 않았으면 null 이다 */
	readonly here: { readonly segment: string; readonly slide: number } | null;
	/** 그 구간이 지금 연 덱에서 몇 번째 슬라이드인지. 없으면 null 이다 */
	slideOf(segment: string): number | null;
	/** 지금(ms) */
	readonly now: number;
};

export type RequestTab = {
	readonly element: HTMLElement;
	/** 적는 칸이 놓이는 자리 */
	readonly slot: HTMLElement;
	/** 목록만 보이는지. 좁은 화면에서는 적는 칸이 따로 뜬다 */
	alone(on: boolean): void;
	show(on: boolean): void;
	draw(view: ListView): void;
	/** 열린 목록의 첫 단추로 초점을 옮긴다 */
	focus(): void;
};

const STATUS = { open: '대기 중', doing: '고치는 중', done: '완료' } as const;
const DAY = 86_400_000;

/** 남긴 때를 짧게 적는다 */
export function ago(at: string, now: number): string {
	const time = Date.parse(at);
	const minutes = Math.floor((now - time) / 60_000);
	if (Number.isNaN(time)) return '';
	if (minutes < 1) return '방금';
	if (minutes < 60) return `${minutes}분 전`;
	const [then, today] = [new Date(time), new Date(now)];
	if (then.toDateString() === today.toDateString()) return `${Math.floor(minutes / 60)}시간 전`;
	if (then.toDateString() === new Date(now - DAY).toDateString()) return '어제';
	return `${then.getFullYear() === today.getFullYear() ? '' : `${then.getFullYear()}년 `}${then.getMonth() + 1}월 ${then.getDate()}일`;
}

/** 자식을 nodes 의 차례로 맞춘다. 자리가 그대로인 것은 건드리지 않는다. 떼었다 붙이면 초점과 조합하던 글자를 잃는다 */
function arrange(parent: Element, nodes: readonly Element[]): void {
	const wanted = new Set(nodes);
	for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
	nodes.forEach((node, i) => { if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null); });
}

export function createRequestTab(doc: Document, o: {
	/** 저장했으면 참이다 */
	edit(id: string, text: string): Promise<boolean>;
	remove(id: string): void;
	restore(id: string): void;
	/** 그 요청이 가리키는 슬라이드로 간다 */
	go(row: Pick<RequestRow, 'segment' | 'beat'>): void;
	/** 목록만 보일 때 새 요청을 적으러 간다 */
	write(): void;
	leave(): void;
}): RequestTab {
	const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
		const element = doc.createElement(tag);
		if (className !== '') element.className = className;
		if (text !== '') element.textContent = text;
		return element;
	};
	/** 마우스로 누른 단추에 초점을 남기지 않는다. 남으면 다음에 누른 방향키가 덱을 넘기지 않는다. 키로 누른 초점은 지킨다 */
	const button = (text: string, press: () => void, act: string): HTMLButtonElement => {
		const element = make('button', '', text);
		element.type = 'button';
		element.dataset.listAct = act;
		element.addEventListener('click', (event) => {
			if (event.detail > 0) element.blur();
			press();
		});
		return element;
	};

	const tab = make('aside', 'ph-request-tab');
	tab.setAttribute('aria-label', '요청');
	tab.hidden = true;
	const head = make('div', 'ph-request-tab-head');
	const filters = make('div', 'ph-request-filter');
	filters.setAttribute('role', 'group');
	filters.setAttribute('aria-label', '보일 요청');
	let all = false;
	let last: ListView | null = null;
	const filter = (on: boolean): void => {
		all = on;
		if (last !== null) draw(last);
	};
	const mine = button('', () => filter(false), 'here');
	const every = button('', () => filter(true), 'all');
	filters.append(mine, every);
	const write = button('새 요청', o.write, 'write');
	const close = button('닫기', o.leave, 'close');
	head.append(make('h2', '', '요청'), filters, write, close);
	const slot = make('div', 'ph-request-slot');
	const list = make('div', 'ph-request-list');
	const note = make('p', 'ph-request-note');
	/** 줄이 바뀌며 사라진 일의 결과를 화면 낭독기에 알린다 */
	const said = make('p', 'ph-request-said');
	said.setAttribute('role', 'status');
	tab.append(head, slot, list, said);

	/** 고치고 있는 줄. 목록이 새로 와도 적던 글을 지킨다 */
	const editing = new Map<string, { readonly element: HTMLElement; update(row: RequestRow): void }>();
	/** 완료한 것을 펼쳐 둔 묶음 */
	const unfolded = new Set<string>();
	/** 그린 줄과 묶음. key 가 같으면 다시 만들지 않는다 */
	const drawn = new Map<string, { readonly key: string; readonly element: HTMLElement }>();
	const redraw = (): void => { if (last !== null) draw(last); };
	const kept = (id: string, key: string, build: () => HTMLElement): HTMLElement => {
		const before = drawn.get(id);
		if (before?.key === key) return before.element;
		const element = build();
		drawn.set(id, { key, element });
		return element;
	};
	/** 다시 그린 줄에서 이어 누를 단추로 초점을 옮긴다. 다른 곳에 가 있으면 두고, 마우스로 눌렀으면 옮기지 않는다 */
	const refocus = (id: string, act: string): void => {
		if (doc.activeElement !== null && doc.activeElement !== doc.body) return;
		tab.querySelector<HTMLElement>(`[data-request-id="${CSS.escape(id)}"] [data-list-act="${act}"]`)?.focus({ preventScroll: true });
	};

	const startEdit = (row: RequestRow, byKey: boolean): void => {
		const element = make('li', 'ph-request-row');
		element.dataset.requestId = row.id;
		element.dataset.editing = '';
		const field = make('textarea');
		field.rows = 3;
		field.value = row.text;
		field.setAttribute('aria-label', '요청 수정');
		const problem = make('p', 'ph-request-problem');
		problem.setAttribute('role', 'alert');
		const stop = (): void => {
			const inside = element.contains(doc.activeElement);
			if (inside && doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
			editing.delete(row.id);
			redraw();
			if (inside && byKey) refocus(row.id, 'edit');
		};
		const save = make('button', 'ph-request-send', '저장');
		save.type = 'button';
		save.dataset.listAct = 'save';
		const store = async (): Promise<void> => {
			const text = field.value.trim();
			if (save.disabled || text === '') return field.focus({ preventScroll: true });
			if (text === row.text || await o.edit(row.id, text)) {
				said.textContent = '요청을 고쳤습니다.';
				stop();
			}
		};
		save.addEventListener('click', () => void store());
		const actions = make('div', 'ph-request-actions');
		const cancel = button('취소', stop, 'cancel');
		actions.append(cancel, save);
		element.append(make('div', 'ph-request-meta', '수정하는 중'), field, problem, actions);
		element.addEventListener('keydown', (event) => {
			if (event.isComposing) return;
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				stop();
			} else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
				event.preventDefault();
				event.stopPropagation();
				if (!event.repeat) void store();
			}
		});
		editing.set(row.id, { element, update: (now) => {
			const taken = now.status !== 'open';
			field.readOnly = now.state === 'saving' || taken;
			save.disabled = now.state === 'saving' || taken || last?.writable !== true;
			save.textContent = now.state === 'saving' ? '저장하는 중' : '저장';
			const text = taken ? '에이전트가 받아 고칠 수 없습니다. 글을 복사해 새 요청으로 남겨 주세요.' : now.problem ?? '';
			if (problem.textContent !== text) problem.textContent = text;
		} });
		redraw();
		field.focus({ preventScroll: true });
		field.setSelectionRange(field.value.length, field.value.length);
	};

	const plainRow = (row: RequestRow, writable: boolean, time: string): HTMLElement => {
		const element = make('li', 'ph-request-row');
		element.dataset.requestId = row.id;
		if (row.state === 'removed' || row.state === 'restoring') {
			element.dataset.gone = '';
			const undo = button('되돌리기', () => {
				o.restore(row.id);
				said.textContent = '요청을 되돌리는 중입니다.';
			}, 'undo');
			undo.disabled = row.state === 'restoring';
			element.append(make('p', '', row.problem ?? (row.state === 'restoring' ? '되돌리는 중입니다.' : '요청을 삭제했습니다.')), undo);
			return element;
		}
		const meta = make('div', 'ph-request-meta', [row.state === 'removing' ? '삭제하는 중' : STATUS[row.status], time].filter(Boolean).join(' · '));
		meta.dataset.status = row.status;
		const text = make('p', 'ph-request-text');
		text.append(...linked(doc, row.text));
		element.append(meta, text);
		if (row.reply !== null) {
			const reply = make('div', 'ph-request-reply');
			const answer = make('p');
			answer.append(...linked(doc, row.reply));
			reply.append(make('span', '', '답변'), answer);
			element.append(reply);
		}
		if (row.problem !== null) {
			const problem = make('p', 'ph-request-problem', row.problem);
			problem.setAttribute('role', 'alert');
			element.append(problem);
		}
		if (row.status === 'doing') element.append(make('p', 'ph-request-lock', '에이전트가 고치는 중이라 수정하거나 삭제할 수 없습니다.'));
		if (row.status === 'open' && writable && row.state === 'idle' && row.etag !== '') {
			const acts = make('div', 'ph-request-row-acts');
			const [first = ''] = row.text.split('\n');
			const named = (one: HTMLButtonElement): HTMLButtonElement => {
				one.setAttribute('aria-label', `${one.textContent}: ${first.slice(0, 30)}`);
				return one;
			};
			if (!isReopened(row.text)) {
				const edit = named(button('수정', () => startEdit(row, false), 'edit'));
				// 키로 눌러 열었으면 닫은 뒤 이 단추로 돌아온다
				edit.addEventListener('keydown', (event) => {
					if (event.key !== 'Enter' && event.key !== ' ' || event.repeat) return;
					event.preventDefault();
					startEdit(row, true);
				});
				acts.append(edit);
			}
			const remove = named(button('삭제', () => {
				const byKey = doc.activeElement === remove;
				o.remove(row.id);
				said.textContent = '요청을 삭제했습니다. 30초 안에 되돌릴 수 있습니다.';
				if (byKey) refocusOnUndo = row.id;
			}, 'remove'));
			acts.append(remove);
			element.append(acts);
		}
		return element;
	};
	/** 지운 줄이 「되돌리기」로 바뀌면 초점을 받을 요청 */
	let refocusOnUndo: string | null = null;

	type Group = { readonly key: string; readonly slide: number | null; readonly rows: RequestRow[] };
	function draw(view: ListView): void {
		last = view;
		if (tab.hidden) return;
		const { here, rows, sending, writable, now } = view;
		const groups = new Map<string, Group>();
		const slideOf = ({ segment }: Pick<RequestRow, 'segment'>): number | null => segment === null ? null : view.slideOf(segment);
		const into = (slide: number | null): Group => {
			const key = String(slide);
			const group = groups.get(key) ?? { key, slide, rows: [] };
			groups.set(key, group);
			return group;
		};
		const isHere = (slide: number | null): boolean => here !== null && slide === here.slide;
		if (here !== null) into(here.slide);
		for (const row of rows) into(slideOf(row)).rows.push(row);
		for (const { spot } of sending) into(spot.slide);
		const alive = rows.filter(({ state }) => state !== 'removed' && state !== 'restoring');
		mine.textContent = `이 슬라이드 ${alive.filter((row) => isHere(slideOf(row))).length + sending.filter(({ spot }) => isHere(spot.slide)).length}`;
		every.textContent = `전체 ${alive.length + sending.length}`;
		mine.setAttribute('aria-pressed', String(!all));
		every.setAttribute('aria-pressed', String(all));

		const seen = new Set<string>();
		const rowOf = (row: RequestRow): HTMLElement => {
			seen.add(row.id);
			const edited = editing.get(row.id);
			if (edited !== undefined && row.state !== 'removed') {
				edited.update(row);
				return edited.element;
			}
			const time = ago(row.at, now);
			const { text, status, reply, state, problem } = row;
			return kept(row.id, JSON.stringify([text, status, reply, state, problem, time, writable, row.etag === '']), () => plainRow(row, writable, time));
		};
		const shown = [...groups.values()].filter(({ slide }) => all || isHere(slide))
			.toSorted((a, b) => Number(isHere(b.slide)) - Number(isHere(a.slide)) || (a.slide ?? Infinity) - (b.slide ?? Infinity));
		const parts = shown.filter((group) => all ? group.rows.length > 0 || sending.some(({ spot }) => spot.slide === group.slide) : true).map((group) => {
			const { key, slide } = group;
			const section = kept('group:' + key, '', () => {
				const element = make('section', 'ph-request-group');
				element.append(make('h3'), make('ul'));
				return element;
			});
			seen.add('group:' + key);
			const [title, items] = section.children;
			const label = slide === null ? '이 발표에 없는 슬라이드' : `${slide}번 슬라이드${isHere(slide) ? ' · 지금 보는 슬라이드' : ''}`;
			const target = group.rows.at(0);
			const goes = slide !== null && !isHere(slide) && target !== undefined;
			if (title.getAttribute('data-label') !== label + goes) {
				title.setAttribute('data-label', label + goes);
				title.replaceChildren(make('span', '', label));
				if (goes) {
					const go = button('이동', () => o.go({ segment: target.segment }), 'go');
					go.setAttribute('aria-label', `${slide}번 슬라이드로 이동`);
					title.append(go);
				}
			}
			const waiting = sending.filter(({ spot }) => spot.slide === slide).map(({ text }, i) => {
				const id = `sending:${key}:${i}`;
				seen.add(id);
				return kept(id, text, () => {
					const element = make('li', 'ph-request-row');
					element.append(make('div', 'ph-request-meta', '남기는 중'), make('p', 'ph-request-text', text));
					return element;
				});
			});
			const [open, done] = [group.rows.filter(({ status }) => status !== 'done'), group.rows.filter(({ status }) => status === 'done')];
			const fold = done.length === 0 ? [] : [kept('fold:' + key, JSON.stringify([done.length, unfolded.has(key)]), () => {
				const element = make('li', 'ph-request-fold');
				const toggle = button(unfolded.has(key) ? '완료한 요청 접기' : `완료 ${done.length}개 보기`, () => {
					const byKey = doc.activeElement === toggle;
					if (!unfolded.delete(key)) unfolded.add(key);
					redraw();
					// 펼치면 단추를 새로 만든다. 키로 눌렀으면 새 단추에서 이어 누른다
					if (byKey) drawn.get('fold:' + key)?.element.querySelector('button')?.focus({ preventScroll: true });
				}, 'fold');
				toggle.setAttribute('aria-expanded', String(unfolded.has(key)));
				element.append(toggle);
				return element;
			})];
			if (fold.length > 0) seen.add('fold:' + key);
			arrange(items, [...waiting, ...open.map(rowOf), ...fold, ...(unfolded.has(key) ? done.map(rowOf) : [])]);
			return section;
		});
		const none = shown.every((group) => group.rows.length === 0) && sending.length === 0;
		const message = view.phase === 'loading' ? '요청을 불러오는 중입니다.'
			: view.phase === 'failed' ? '요청을 불러오지 못했습니다. 잠시 뒤 다시 읽습니다.'
				: none ? all ? '이 덱에 남긴 요청이 없습니다.' : '이 슬라이드에 남긴 요청이 없습니다.' : '';
		if (note.textContent !== message) note.textContent = message;
		arrange(list, [...parts, ...(message === '' ? [] : [note])]);
		for (const id of drawn.keys()) if (!seen.has(id)) drawn.delete(id);
		for (const id of editing.keys()) if (!rows.some((row) => row.id === id)) editing.delete(id);
		if (refocusOnUndo !== null && rows.some(({ id, state }) => id === refocusOnUndo && state === 'removed')) {
			refocus(refocusOnUndo, 'undo');
			refocusOnUndo = null;
		}
	}

	return {
		element: tab,
		slot,
		alone: (on) => {
			tab.toggleAttribute('data-alone', on);
			slot.hidden = on;
			write.hidden = !on;
		},
		show: (on) => {
			if (!on && doc.activeElement instanceof HTMLElement && tab.contains(doc.activeElement)) doc.activeElement.blur();
			tab.hidden = !on;
			if (on) redraw();
		},
		draw,
		focus: () => (all ? every : mine).focus({ preventScroll: true })
	};
}
