/**
 * 발표 화면의 요청 탭. 맨 위에 적는 칸이 놓일 자리를 두고, 그 아래에 이 덱에 남은 요청을 슬라이드로 묶어 보인다. 줄에서 하는 일은 부르는
 * 쪽이 request-rows 에 넘긴다. 목록은 다른 창과 에이전트가 바꿀 때마다 다시 그리므로, 바뀐 줄만 갈아 끼워 누르던 단추와 고치던 글을 지킨다.
 * 고치는 줄은 덱을 넘기거나 거르개를 바꿔도, 그 요청이 완료되거나 지워져도 사람이 닫을 때까지 남는다.
 */
import type { RequestRow, RowsView } from './request-rows.client.ts';
import { linked } from './request-status.client.ts';
import { isReopened, type EditJson, type SpotJson } from './slide-request.wire.ts';

/** 목록에 보일 것 */
export type ListView = RowsView & {
	readonly onlyShown?: boolean;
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
	/** 줄의 글을 고치는 칸에 초점이 있는지 */
	typing(): boolean;
	/** 고치던 글. 문서를 다시 부를 때 간직한다 */
	edits(): EditJson[];
	/** 간직했던 글을 이어 고친다 */
	resume(edits: readonly EditJson[]): void;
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

/** 자식을 nodes 의 차례로 맞춘다. 떼었다 붙이면 초점과 조합하던 글자를 잃으므로, 초점이 든 것은 그대로 두고 나머지를 앞뒤로 옮긴다 */
function arrange(parent: Element, nodes: readonly Element[]): void {
	const wanted = new Set(nodes);
	for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
	const still = Math.max(0, nodes.findIndex((node) => node.parentElement === parent && node.contains(parent.ownerDocument.activeElement)));
	if (nodes.length > 0 && nodes[still].parentElement !== parent) parent.prepend(nodes[still]);
	for (let i = still - 1; i >= 0; i -= 1) if (nodes[i + 1].previousElementSibling !== nodes[i]) nodes[i + 1].before(nodes[i]);
	for (let i = still + 1; i < nodes.length; i += 1) if (nodes[i - 1].nextElementSibling !== nodes[i]) nodes[i - 1].after(nodes[i]);
}

/** 고치고 있는 줄 */
type Edit = {
	readonly element: HTMLElement;
	/** 마지막으로 읽은 그 요청 */
	row(): RequestRow;
	/** 목록에서 다시 읽은 요청. 목록에 없으면 null 이다 */
	update(row: RequestRow | null): void;
	kept(): EditJson | null;
};

export function createRequestTab(doc: Document, o: {
	/** 그 판의 글을 고친다. 저장했으면 null, 하지 못했으면 까닭이다 */
	edit(id: string, etag: string, text: string): Promise<string | null>;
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
	const locked = make('p', 'ph-request-note', '지금은 이 공간에 저장할 수 없어 수정하거나 삭제할 수 없습니다.');
	/** 줄이 바뀌며 사라진 일의 결과를 화면 낭독기에 알린다 */
	const said = make('p', 'ph-request-said');
	said.setAttribute('role', 'status');
	tab.append(head, slot, list, said);

	const editing = new Map<string, Edit>();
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
		drawn.get(id)?.element.querySelector<HTMLElement>(`[data-list-act="${act}"]`)?.focus({ preventScroll: true });
	};

	/** 줄을 고치는 칸으로 바꾼다. typed 는 앞 문서에서 고치던 글이다 */
	const startEdit = (row: RequestRow, byKey: boolean, typed?: string): void => {
		const element = make('li', 'ph-request-row');
		element.dataset.requestId = row.id;
		element.dataset.editing = '';
		const field = make('textarea');
		field.rows = 3;
		field.value = typed ?? row.text;
		field.setAttribute('aria-label', '요청 수정');
		const problem = make('p', 'ph-request-problem');
		problem.setAttribute('role', 'alert');
		/** 저장은 사람이 본 판에만 한다. 다른 곳에서 바꾼 글은 보이고, 「이어서 고치기」를 눌러야 그 판으로 넘어간다 */
		let base = { etag: row.etag, text: row.text };
		let now = row;
		let missing = false;
		let saving = false;
		let locked = false;
		let refused: string | null = null;
		const theirs = make('p');
		const changed = make('div', 'ph-request-changed');
		changed.append(make('span', '', '다른 곳에서 고친 글'), theirs, button('이어서 고치기', () => {
			base = { etag: now.etag, text: now.text };
			refused = null;
			sync();
			field.focus({ preventScroll: true });
		}, 'adopt'));
		const save = make('button', 'ph-request-send', '저장');
		save.type = 'button';
		save.dataset.listAct = 'save';
		const sync = (): void => {
			const gone = missing ? '다른 곳에서 삭제한 요청입니다. 글을 복사해 새 요청으로 남겨 주세요.'
				: now.status !== 'open' || isReopened(now.text) ? '에이전트가 받아 고칠 수 없습니다. 글을 복사해 새 요청으로 남겨 주세요.' : null;
			// 글이 그대로거나 저장하려던 글과 같으면 물을 것이 없다. 답을 받지 못한 저장이 되어 있을 때도 그렇다
			const same = now.text === field.value.trim();
			if (gone === null && now.etag !== '' && (now.text === base.text || same)) base = { etag: now.etag, text: now.text };
			// 저장이 풀렸거나 이미 저장되어 있으면 앞의 까닭은 지난 말이다
			if (same || locked && last?.writable === true) refused = null;
			locked = last?.writable === false;
			const differs = gone === null && now.text !== base.text;
			if (theirs.textContent !== now.text) theirs.textContent = now.text;
			changed.hidden = !differs;
			field.readOnly = saving;
			// 저장하는 동안에도 단추를 막지 않는다. 막은 단추는 초점을 잃어 다음 키가 덱으로 간다. 막아야 하면 초점을 글 칸으로 옮긴다
			const barred = gone !== null || differs || locked;
			if (barred && doc.activeElement === save) field.focus({ preventScroll: true });
			save.disabled = barred;
			save.setAttribute('aria-busy', String(saving));
			save.textContent = saving ? '저장하는 중' : '저장';
			const said = gone ?? refused ?? '';
			if (problem.textContent !== said) problem.textContent = said;
		};
		const stop = (): void => {
			const inside = element.contains(doc.activeElement);
			if (inside && doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
			editing.delete(row.id);
			redraw();
			if (inside && byKey) refocus(row.id, 'edit');
		};
		const store = async (): Promise<void> => {
			const text = field.value.trim();
			if (saving) return;
			if (save.disabled || text === '') return field.focus({ preventScroll: true });
			if (text === base.text) return stop();
			saving = true;
			refused = null;
			sync();
			refused = await o.edit(row.id, base.etag, text);
			saving = false;
			if (editing.get(row.id)?.element !== element) return;
			// 답은 잃었어도 다시 읽은 목록에 그 글이 있으면 저장된 것이다
			if (refused !== null && now.text !== text) return sync();
			said.textContent = '요청을 고쳤습니다.';
			stop();
		};
		save.addEventListener('click', () => void store());
		const actions = make('div', 'ph-request-actions');
		actions.append(button('취소', stop, 'cancel'), save);
		element.append(make('div', 'ph-request-meta', '수정하는 중'), field, problem, changed, actions);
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
		editing.set(row.id, {
			element,
			row: () => now,
			update: (next) => {
				// 목록을 아직 읽지 못했으면 지워졌는지 알 수 없다
				missing = next === null && last?.phase === 'ready';
				now = next ?? now;
				sync();
			},
			kept: () => field.value.trim() === base.text ? null
				: { id: row.id, etag: base.etag, before: base.text, at: row.at, segment: row.segment, text: field.value }
		});
		sync();
		redraw();
		if (typed !== undefined) return;
		field.focus({ preventScroll: true });
		field.setSelectionRange(field.value.length, field.value.length);
	};

	/** 줄의 상태와 남긴 때. 때는 줄을 다시 만들지 않고 고쳐 적는다 */
	const metaOf = (row: RequestRow, now: number): string => [row.state === 'removing' ? '삭제하는 중' : STATUS[row.status], ago(row.at, now)].filter(Boolean).join(' · ');
	const plainRow = (row: RequestRow, writable: boolean): HTMLElement => {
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
		const meta = make('div', 'ph-request-meta');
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
		// 다시 연 요청의 글에는 이전 답이 이어져 있다. 지우면 그 기록까지 사라지므로 이 화면에서는 읽기만 한다
		if (row.status === 'open' && !isReopened(row.text) && writable && row.state === 'idle' && row.etag !== '') {
			const acts = make('div', 'ph-request-row-acts');
			const [first = ''] = row.text.split('\n');
			const named = (one: HTMLButtonElement): HTMLButtonElement => {
				one.setAttribute('aria-label', `${one.textContent}: ${first.slice(0, 30)}`);
				return one;
			};
			const edit = named(button('수정', () => startEdit(row, false), 'edit'));
			// 키로 눌러 열었으면 닫은 뒤 이 단추로 돌아온다
			edit.addEventListener('keydown', (event) => {
				if (event.key !== 'Enter' && event.key !== ' ' || event.repeat) return;
				event.preventDefault();
				startEdit(row, true);
			});
			acts.append(edit);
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
		const { here, sending, writable, now } = view;
		/** 다시 만들 줄의 단추에 초점이 있으면 새 단추로 옮긴다 */
		const pressed = [...drawn].flatMap(([id, { element }]) => {
			const { activeElement } = doc;
			const act = activeElement instanceof HTMLElement && element.matches('li') && element.contains(activeElement) ? activeElement.dataset.listAct : undefined;
			return act === undefined ? [] : [{ id, act }];
		});
		for (const [id, edit] of editing) edit.update(view.rows.find((row) => row.id === id) ?? null);
		const lost = [...editing.values()].map((edit) => edit.row()).filter(({ id }) => !view.rows.some((row) => row.id === id));
		const visible = !view.onlyShown ? view.rows : view.rows.filter((row) => row.segment === null || view.slideOf(row.segment) !== null);
		const rows = [...visible, ...lost].toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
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
		// 고치는 줄은 다른 슬라이드를 보고 있어도 남긴다. 사라지면 치던 글이 덱의 키가 된다
		for (const row of rows) if (all || isHere(slideOf(row)) || editing.has(row.id)) into(slideOf(row)).rows.push(row);
		for (const { spot } of sending) if (all || isHere(spot.slide)) into(spot.slide);
		const alive = visible.filter(({ state }) => state !== 'removed' && state !== 'restoring');
		mine.textContent = `이 슬라이드 ${alive.filter((row) => isHere(slideOf(row))).length + sending.filter(({ spot }) => isHere(spot.slide)).length}`;
		every.textContent = `전체 ${alive.length + sending.length}`;
		mine.setAttribute('aria-pressed', String(!all));
		every.setAttribute('aria-pressed', String(all));

		const seen = new Set<string>();
		const rowOf = (row: RequestRow): HTMLElement => {
			seen.add(row.id);
			const edited = editing.get(row.id);
			if (edited !== undefined) return edited.element;
			const { text, status, reply, state, problem } = row;
			const element = kept(row.id, JSON.stringify([text, status, reply, state, problem, writable, row.etag === '']), () => plainRow(row, writable));
			const meta = element.querySelector('.ph-request-meta');
			const told = metaOf(row, now);
			if (meta !== null && meta.textContent !== told) meta.textContent = told;
			return element;
		};
		const shown = [...groups.values()].toSorted((a, b) => Number(isHere(b.slide)) - Number(isHere(a.slide)) || (a.slide ?? Infinity) - (b.slide ?? Infinity));
		const filled = (group: Group): boolean => group.rows.length > 0 || sending.some(({ spot }) => spot.slide === group.slide);
		const parts = shown.filter((group) => filled(group) || !all).map((group) => {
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
			const folded = ({ id, status }: RequestRow): boolean => status === 'done' && !editing.has(id);
			const [open, done] = [group.rows.filter((row) => !folded(row)), group.rows.filter(folded)];
			const fold = done.length === 0 ? [] : [kept('fold:' + key, JSON.stringify([done.length, unfolded.has(key)]), () => {
				const element = make('li', 'ph-request-fold');
				const toggle = button(unfolded.has(key) ? '완료한 요청 접기' : `완료 ${done.length}개 보기`, () => {
					if (!unfolded.delete(key)) unfolded.add(key);
					redraw();
				}, 'fold');
				toggle.setAttribute('aria-expanded', String(unfolded.has(key)));
				element.append(toggle);
				return element;
			})];
			if (fold.length > 0) seen.add('fold:' + key);
			arrange(items, [...waiting, ...open.map(rowOf), ...fold, ...(unfolded.has(key) ? done.map(rowOf) : [])]);
			return section;
		});
		const none = !shown.some((group) => (all || isHere(group.slide)) && filled(group));
		const message = view.phase === 'loading' ? '요청을 불러오는 중입니다.'
			: view.phase === 'failed' ? '요청을 불러오지 못했습니다. 잠시 뒤 다시 읽습니다.'
				: none ? all ? '이 덱에 남긴 요청이 없습니다.' : '이 슬라이드에 남긴 요청이 없습니다.' : '';
		if (note.textContent !== message) note.textContent = message;
		locked.hidden = writable || view.phase !== 'ready' || !rows.some(({ status }) => status === 'open');
		// 지금 보는 슬라이드의 묶음이 맨 앞이다. 다른 슬라이드에서 고치던 줄은 그 뒤에 남는다
		const told = message === '' ? [] : [note];
		arrange(list, [locked, ...(all ? [...parts, ...told] : [...parts.slice(0, 1), ...told, ...parts.slice(1)])]);
		for (const { id, act } of pressed) refocus(id, act);
		for (const id of drawn.keys()) if (!seen.has(id)) drawn.delete(id);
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
		typing: () => doc.activeElement instanceof HTMLTextAreaElement && list.contains(doc.activeElement),
		edits: () => [...editing.values()].flatMap((edit) => edit.kept() ?? []),
		resume: (edits) => {
			for (const { before, text, ...row } of edits) {
				startEdit({ ...row, text: before, status: 'open', reply: null, number: null, state: 'idle', problem: null }, false, text);
			}
		},
		focus: () => (all ? every : mine).focus({ preventScroll: true })
	};
}
