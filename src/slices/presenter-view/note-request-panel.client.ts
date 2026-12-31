import type { NotePanelApi, NoteRequest } from './note-agent.client.ts';
import { compare, selection, splitSentences } from './note-request-panel-diff.client.ts';
import {
	changed, draftStore, inboxStatus, location, missingTarget, ordered, reviewIssue, same, scopes, status, type Entry, type SavedDraft, type Spot
} from './note-request-panel-state.client.ts';
import { mountStudio } from './note-studio.client.ts';
import { button, element } from './parts.client.ts';

type Change = Parameters<NotePanelApi['change']>[1];
const presentationKeys = new Set(['PageUp', 'PageDown', 'KeyB', 'Period', 'KeyW']);
const presets = [
	['질문으로 바꾸기', '결론은 다음 장으로 미루고, 이 장에서는 청중에게 질문을 던져 줘.'],
	['짧게 줄이기', '핵심만 남겨 한 호흡에 읽을 수 있게 줄여 줘.']
] as const;

/** 작성 중에는 처음 고른 자리와 판을 유지한다. 답변이 와도 발표자의 읽기와 입력을 끊지 않는다. */
export function mountNoteRequests(api: NotePanelApi) {
	const { box } = api;
	const doc = box.ownerDocument;
	const main = box.closest('.ph-presenter');
	const tools = box.querySelector('.ph-presenter-notes-size');
	if (!tools) return () => {};
	const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => element(doc, tag, cls, text);
	function action(id: string, text: string, click: (event: MouseEvent) => void, cls = '') {
		const control = button(doc, cls, text);
		if (id) control.id = 'nr-' + id;
		control.onclick = event => { if (!busy) click(event); };
		return control;
	}
	function picker(id: string, label: string, choices: Record<string, string>, value: string) {
		const select = el('select', '');
		select.id = 'nr-' + id;
		select.setAttribute('aria-label', label);
		for (const [key, name] of Object.entries(choices)) {
			const option = el('option', '', name);
			option.value = key;
			select.append(option);
		}
		select.value = value;
		return select;
	}

	let stopped = false;
	let busy = false;
	let ime = false;
	let failure = '';
	let composing: Entry | undefined;
	const drafts = draftStore(doc.defaultView, api.path);
	const warn = (event: BeforeUnloadEvent) => {
		if (drafts.atRisk()) event.preventDefault();
	};
	doc.defaultView?.addEventListener('beforeunload', warn);
	let picked: { spot: Spot; range: NonNullable<ReturnType<typeof selection>> } | undefined;
	let detail: NoteRequest | undefined;
	let sent: Pick<NoteRequest, 'id' | 'revision'> | undefined;
	let copyAttempt = 0;
	let refresh: () => void = () => {};
	const panel = el('section', '');
	panel.id = 'nr-panel';
	panel.setAttribute('aria-labelledby', 'nr-heading');
	panel.tabIndex = -1;
	panel.hidden = true;
	box.after(panel);
	const open = action('open', '에이전트 요청', () => {
		const spot = api.current();
		if (spot.segment < 0 || (!api.ready() && !drafts.has(spot))) return;
		const range = !api.ready() ? undefined : picked && same(picked.spot, spot) && picked.spot[picked.range.field] === spot[picked.range.field]
			? picked.range : selection(box, spot);
		picked = undefined;
		const { segment, beat, tag, beatNotes } = spot;
		const field = beat && beatNotes ? 'beatNotes' : 'notes';
		const entry: Entry = { spot, draft: { segment, beat, scope: 'both', prompt: '', ...(tag && { tag }),
			...(range ?? { field, start: 0, end: 0 }) } };
		if (range) doc.getSelection()?.removeAllRanges();
		compose(drafts.take(entry));
	});
	open.onpointerdown = () => {
		const spot = api.current();
		const range = selection(box, spot);
		picked = range && { spot, range };
	};
	open.onpointercancel = () => { picked = undefined; };
	const inbox = action('inbox', '', () => {
		const items = api.list();
		if (items.length === 1 && items[0] && !drafts.detached(api).length) review(items[0]);
		else list();
	});
	inbox.setAttribute('aria-live', 'polite');
	const quick = action('quick-copy', '', () => {
		const item = pending();
		if (item && !quick.hidden && panel.hidden) void copy(item);
	});
	// 포인터로 복사한 뒤에는 스페이스로 발표를 계속한다. 키보드로 누른 단추는 초점을 유지한다.
	quick.addEventListener('click', (event) => {
		if (event.detail > 0) quick.blur();
	});
	quick.setAttribute('aria-live', 'polite');
	tools.append(open, inbox, quick);
	function copyLabel(copied: boolean) {
		const label = copied ? '복사 완료' : '보낼 말 복사';
		quick.setAttribute('aria-label', label);
		quick.replaceChildren(el('span', 'nr-long', label), el('span', 'nr-short', copied ? '복사됨' : '복사'));
	}
	/** 다른 탭에서 새 요청을 추가하거나 이 요청을 고쳐도 복사할 판이 바뀌지 않는다. */
	function pending() {
		if (!sent || !api.ready() || api.error()) return;
		const { id, revision } = sent;
		return api.list().find(row => row.id === id && row.revision === revision &&
			row.state === 'pending' && !row.stale);
	}
	const issue = el('p', 'nr-issue');
	issue.setAttribute('role', 'alert');
	const head = el('header', 'nr-head');
	const body = el('div', 'nr-body');
	const foot = el('div', 'nr-bar');
	const more = action('more', '더 읽기', () => body.scrollBy({ top: Math.round(body.clientHeight * 0.8) }));
	const overflow = () => { more.hidden = body.scrollHeight - body.scrollTop <= body.clientHeight + 3; };
	const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(overflow);
	resize?.observe(body);
	body.addEventListener('scroll', overflow);
	const contents = new MutationObserver(overflow);
	contents.observe(body, { childList: true, subtree: true });
	panel.append(head, body, issue, foot);
	const overview = () => !!main?.hasAttribute('data-overview');
	function header() {
		const editing = box.hasAttribute('data-editing');
		const items = api.list();
		const saved = drafts.has(api.current());
		open.hidden = editing || (!api.ready() && !saved);
		const detached = drafts.detached(api).length;
		inbox.hidden = editing || (!items.length && !detached);
		inbox.title = detached ? '보관한 초안과 요청 보기' : '보낸 요청과 답변 보기 · 대기 중에는 복사, 수정, 삭제할 수 있습니다.';
		const item = pending();
		quick.hidden = editing || !item;
		if (item) quick.title = location(item, api.firstPage) + ' · 방금 보낸 요청을 에이전트에게 전달할 말 복사';
		const text = saved ? '이어서 요청' : '에이전트 요청';
		if (!inbox.hidden) {
			if (open.title !== text) {
				open.title = text;
				open.replaceChildren(el('span', 'nr-long', text), el('span', 'nr-short', saved ? '이어서' : '새 요청'));
			}
		} else {
			open.removeAttribute('title');
			if (open.textContent !== text) open.textContent = text;
		}
		const { label, ready } = items.length ? inboxStatus(items) : { label: '보관한 초안 ' + detached, ready: false };
		if (inbox.textContent !== label) inbox.textContent = label;
		inbox.dataset.ready = String(ready);
		for (const b of [open, inbox]) {
			b.setAttribute('aria-controls', panel.id);
			b.setAttribute('aria-expanded', String(!panel.hidden && (b === open) === !!composing));
		}
	}
	function close(focus = true) {
		const target = composing ? open : inbox;
		if (composing) drafts.keep(composing);
		composing = detail = undefined;
		refresh = () => {};
		ime = false;
		panel.hidden = true;
		delete panel.dataset.mode;
		delete box.dataset.composing;
		box.inert = overview();
		head.replaceChildren();
		body.replaceChildren();
		foot.replaceChildren();
		header();
		if (focus && !overview()) (target.hidden ? open : target).focus({ preventScroll: true });
	}
	function shell(mode: string, title: string, entry?: Entry, item?: NoteRequest) {
		copyAttempt++;
		composing = entry;
		detail = item;
		failure = '';
		ime = false;
		panel.dataset.mode = mode;
		panel.hidden = false;
		panel.inert = overview();
		box.inert = true;
		box.dataset.composing = '';
		const heading = el('h2', '', title);
		heading.id = 'nr-heading';
		head.replaceChildren(heading, more);
		const back = item || mode === 'draft' ? action('list', '요청 목록', list) : undefined;
		if (back) head.append(back);
		const spot = item && missingTarget(item) ? undefined : entry?.spot ?? item;
		const jump = action('jump', '이 장면 보기', () => { if (spot) api.go(spot.segment, spot.beat); });
		if (spot) head.append(jump);
		head.append(action('close', '닫기', event => close(event.detail === 0)));
		body.replaceChildren();
		foot.replaceChildren();
		body.scrollTop = panel.scrollTop = 0;
		header();
		panel.focus({ preventScroll: true });
		return (problem = '') => {
			const current = api.current();
			if (back) back.hidden = api.list().length + drafts.detached(api).length < (item ? 2 : 1);
			jump.hidden = !spot || (spot.segment === current.segment && spot.beat === current.beat);
			issue.textContent = failure || problem || api.error();
			panel.setAttribute('aria-busy', String(busy));
			for (const b of panel.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button,select')) {
				b.disabled = busy || (b.hasAttribute('data-write') && !api.ready());
			}
		};
	}
	async function write<T>(operation: () => Promise<T>, done: (result: T) => void, recover = false) {
		if (busy || (!recover && !api.ready())) return;
		busy = true;
		failure = '';
		refresh();
		let result: T;
		try {
			result = await operation();
		} catch (err) {
			busy = false;
			failure = err instanceof Error ? err.message : '요청을 처리하지 못했습니다.';
			if (!stopped) sync();
			return;
		}
		busy = false;
		if (!stopped) done(result);
	}

	function compose(entry: Entry) {
		const { draft, spot, editing } = entry;
		const update = shell('compose', editing ? '요청 수정' : draft.parent ? '다시 요청' : '에이전트 요청', entry);
		const edited = () => {
			drafts.persist(entry);
			refresh();
		};
		const context = el('div', 'nr-context');
		context.append(el('h3', '', location(spot, api.firstPage)), el('p', 'nr-title', spot.title));
		const excerpt = el('div', 'nr-excerpt');
		const fields = el('div', 'nr-fields');
		let anchor: number | undefined;
		const reset = () => {
			anchor = undefined;
			draft.start = draft.end = 0;
			showText();
			edited();
			excerpt.querySelector('button')?.focus({ preventScroll: true });
		};
		const showText = () => {
			const source = spot[draft.field];
			const choices = { notes: '슬라이드 노트', beatNotes: '장면 노트' };
			const field = picker('field', '대상 노트', choices, draft.field);
			field.onchange = () => {
				anchor = undefined;
				draft.field = field.value === 'notes' ? 'notes' : 'beatNotes';
				draft.start = draft.end = 0;
				showText();
				edited();
				fields.querySelector('select')?.focus({ preventScroll: true });
			};
			fields.replaceChildren(spot.beat && !entry.previous ? field : el('strong', '', choices[draft.field]));
			excerpt.replaceChildren();
			const sentences = editing ? [] : splitSentences(source);
			const first = sentences.findIndex(({ start }) => start === draft.start);
			const last = sentences.findIndex(({ end }) => end === draft.end);
			if (!editing && draft.end) fields.append(action('clear', '선택 해제', reset));
			// 직접 드래그한 구절은 문장 경계 밖으로 넓히지 않는다.
			if (draft.end && (first < 0 || last < first)) {
				excerpt.append(source.slice(0, draft.start), el('mark', '', source.slice(draft.start, draft.end)), source.slice(draft.end));
			} else if (editing) {
				excerpt.textContent = source || '내용 없음';
			} else if (sentences.length) {
				if (!draft.end) {
					const touch = doc.defaultView?.matchMedia?.('(pointer:coarse)').matches;
					fields.append(el('span', '', touch ? '문장을 누르면 그 부분만 수정' : '한 문장 선택 · Shift로 범위 선택'));
				}
				for (const [index, { start, end, text }] of sentences.entries()) {
					const pressed = !!draft.end && index >= first && index <= last;
					const choose = (event: MouseEvent) => {
						if (event.shiftKey && first >= 0 && last >= first) {
							anchor ??= first;
							draft.start = sentences[Math.min(anchor, index)]?.start ?? start;
							draft.end = sentences[Math.max(anchor, index)]?.end ?? end;
						} else {
							anchor = index;
							const clear = pressed && first === last;
							draft.start = clear ? 0 : start;
							draft.end = clear ? 0 : end;
						}
						showText();
						edited();
						excerpt.querySelectorAll('button')[index]?.focus({ preventScroll: true });
					};
					const sentence = action('', text, choose, 'nr-sentence');
					sentence.setAttribute('aria-pressed', String(pressed));
					if (pressed) sentence.replaceChildren(el('mark', '', text));
					excerpt.append(sentence);
				}
			} else excerpt.textContent = '새 노트를 요청할 수 있습니다.';
		};
		showText();
		context.append(fields, excerpt);
		const input = el('div', 'nr-input');
		const prompt = el('textarea', '');
		prompt.id = 'nr-prompt';
		prompt.rows = 3;
		prompt.maxLength = 8192;
		prompt.value = draft.prompt;
		prompt.placeholder = draft.parent ? '어떤 점을 더 바꿀까요?' : '어떤 흐름으로 바꾸고 싶으세요?';
		const label = el('label', '', '수정 방향');
		label.htmlFor = prompt.id;
		const preset = el('div', 'nr-presets');
		for (const [name, suggestion] of presets) {
			preset.append(action('', name, () => {
				prompt.value = prompt.value.trim() ? prompt.value.trimEnd() + '\n' + suggestion : suggestion;
				prompt.dispatchEvent(new Event('input'));
				prompt.focus();
			}));
		}
		const discard = action('cancel', '초안 버리기', event => {
			draft.prompt = '';
			draft.end = 0;
			close(event.detail === 0);
		});
		preset.append(discard);
		input.append(label, prompt, preset);
		body.append(context, input);
		const screen = api.fields?.(spot.segment);
		const labels = Object.values(screen ?? {});
		const noScreen = !!screen && !labels.length;
		if (noScreen && !draft.prompt) draft.scope = 'note';
		const scope = picker('scope', '수정 범위', scopes, draft.scope);
		if (noScreen) {
			for (const option of scope.options) option.disabled = option.value !== 'note';
		}
		const allowed = el('div', 'nr-info nr-allowed');
		const list = labels.join(', ');
		if (noScreen) allowed.textContent = '수정할 수 있는 화면 글이 없습니다. 노트만 요청할 수 있습니다.';
		else if (list.length > 60 || labels.length > 4) {
			const details = el('details', '');
			details.append(el('summary', '', '수정할 수 있는 화면 글 ' + labels.length + '개'), el('p', '', list));
			allowed.append(details);
		} else allowed.textContent = '수정할 수 있는 화면 글 · ' + list;
		if (screen) input.append(allowed);
		const showScope = () => {
			preset.toggleAttribute('data-screen', draft.scope === 'screen');
			allowed.hidden = !noScreen && draft.scope === 'note';
		};
		scope.onchange = () => {
			draft.scope = scope.value === 'note' || scope.value === 'screen' ? scope.value : 'both';
			showScope();
			edited();
		};
		showScope();
		const send = action('send', '', () => {
			void write(() => api.send({ ...draft }, editing), (id) => {
				sent = { id, revision: editing ? editing.revision + 1 : 1 };
				copyLabel(false);
				composing = undefined;
				drafts.persist();
				close(false);
			});
		}, 'nr-primary');
		send.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
		foot.append(scope, send);
		prompt.oninput = () => { draft.prompt = prompt.value; failure = ''; edited(); };
		refresh = () => {
			const previous = entry.previous;
			const latest = previous && api.list().find(row => row.id === previous.id);
			const invalid = previous && (!latest || latest.missing || latest.unconfirmed ||
				latest.revision !== previous.revision || latest.state !== previous.state || latest.stale !== previous.stale);
			const problem = invalid ? '요청이 바뀌었습니다. 최신 상태를 확인하세요.' :
				entry.needsSelection && !draft.end ? '현재 노트에서 수정할 문장을 다시 선택하세요.' :
				noScreen && draft.scope !== 'note' ? '수정 범위를 노트만으로 바꾸세요.' : '';
			const blocked = !api.ready() && !busy;
			update(blocked && api.deckChanged?.() ? drafts.atRisk()
				? '덱이 바뀌었습니다. 두 창을 새로고침하기 전에 초안을 복사하세요.'
				: '덱이 바뀌어 지금은 보낼 수 없습니다. 초안을 복사하거나 두 창을 새로고침하세요.'
				: problem || (blocked ? api.error() || '발표 연결과 쓰기 권한을 확인하세요.' : ''));
			prompt.readOnly = busy;
			send.disabled = busy || !!problem || !api.ready() || !draft.prompt.trim() || draft.prompt.length > prompt.maxLength;
			send.textContent = busy ? '보내는 중' : editing ? '수정하기' : '요청 보내기';
			discard.hidden = !draft.prompt && !draft.end;
			for (const shortcut of preset.querySelectorAll<HTMLButtonElement>('button:not(#nr-cancel)')) {
				shortcut.disabled = busy || draft.prompt.length > 8100;
			}
		};
		edited();
		if (doc.defaultView?.matchMedia?.('(pointer:fine)').matches) prompt.focus({ preventScroll: true });
	}

	function list() {
		const update = shell('list', '이 덱의 노트 요청');
		const snapshot = ordered(api.list(), api.current());
		const detached = drafts.detached(api);
		for (const data of detached) {
			const row = action('', '', () => readDraft(data), 'nr-item nr-draft');
			row.append(el('strong', '', '보관한 초안'), el('span', '', '읽기 전용'), el('p', '', data.prompt));
			body.append(row);
		}
		for (const item of snapshot) {
			const row = action('', '', () => review(item), 'nr-item');
			row.append(el('strong', '', location(item, api.firstPage)), el('span', '', status(item)), el('p', '', item.prompt));
			if (item.author) row.append(el('small', '', '요청자 ' + item.author));
			body.append(row);
		}
		refresh = () => {
			const items = ordered(api.list(), api.current());
			const current = drafts.detached(api);
			if (!items.length && !current.length) return close(false);
			if (items.length !== snapshot.length || items.some((it, i) => changed(it, snapshot[i])) ||
				current.length !== detached.length || current.some((row, i) => row !== detached[i])) {
				const scroll = body.scrollTop;
				list();
				body.scrollTop = scroll;
			} else update();
		};
		refresh();
	}

	/** 새 목록을 받더라도 복사 중인 글과 선택은 그대로 둔다. */
	function readDraft(data: SavedDraft) {
		const update = shell('draft', '보관한 초안');
		const text = el('textarea', 'nr-copy-fallback');
		text.id = 'nr-saved-draft';
		text.setAttribute('aria-label', '보관한 초안');
		text.readOnly = true;
		text.rows = 5;
		text.value = data.prompt;
		const message = el('p', 'nr-copy-status');
		message.setAttribute('role', 'status');
		body.append(el('p', 'nr-info', '원래 장면이나 요청을 확인할 수 없어 글만 보관했습니다.'), text, message);
		foot.append(action('discard-draft', '초안 버리기', event => {
			drafts.discard(data);
			close(event.detail === 0);
		}), action('copy-draft', '초안 복사', async event => {
			if (event.detail && event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
			const attempt = ++copyAttempt;
			const active = () => !stopped && attempt === copyAttempt && text.isConnected && !overview() && !box.hasAttribute('data-editing');
			try {
				const clipboard = doc.defaultView?.navigator.clipboard;
				if (!clipboard) throw new Error();
				await clipboard.writeText(data.prompt);
				if (active()) message.textContent = '초안을 복사했습니다.';
			} catch {
				if (!active()) return;
				message.textContent = '선택한 글을 복사해 주세요.';
				text.focus();
				text.select();
			}
		}, 'nr-primary'));
		refresh = () => update();
		refresh();
	}

	function followup(item: NoteRequest, edit: boolean) {
		const { segment, beat, field, scope, stale, tag } = item;
		const current = api.current();
		const here = same(item, current);
		if (missingTarget(item) || (!here && segment === current.segment && beat === current.beat)) {
			failure = '요청한 장면을 찾을 수 없습니다. 덱을 다시 열어 확인하세요.';
			refresh();
			return;
		}
		if (stale && !here) return refresh();
		const spot = here ? current : {
			segment, beat, tag, title: item.title, notes: '', beatNotes: '', [field]: item.source,
			...(item.segmentId && item.progress !== undefined && { segmentId: item.segmentId, progress: item.progress })
		};
		if (!stale && spot[field] !== item.source) {
			failure = '요청한 노트와 현재 노트가 다릅니다. 최신 판을 확인하세요.';
			refresh();
			return;
		}
		if (stale && item.end && !spot[field].trim()) {
			failure = '수정할 구절이 남아 있지 않습니다. 이 장면에서 새 요청을 작성하세요.';
			refresh();
			return;
		}
		const parent = edit ? item.parent : item.id;
		const draft = { segment, beat, field, scope, start: stale ? 0 : item.start, end: stale ? 0 : item.end,
			prompt: edit || stale ? item.prompt : '', ...(parent && { parent }), ...(!stale ? { tag } : spot.tag ? { tag: spot.tag } : {}) };
		compose(drafts.take({ spot, draft, previous: item, needsSelection: !!item.end, ...(edit && { editing: item }) }));
	}

	/** 반영할 수 있는 답변의 조작을 열고, 현재 요청 상태에 따라 저장과 복구를 구별한다. */
	function review(item: NoteRequest) {
		const { state, proposal, unconfirmed, stale } = item;
		const missing = missingTarget(item);
		const title = state === 'reply' && !proposal?.outcome && !unconfirmed ? '수정안 검토' : '노트 요청 · ' + status(item);
		const update = shell(state, title, undefined, item);
		const meta = el('div', 'nr-meta');
		meta.append(el('strong', '', location(item, api.firstPage)), el('span', '', scopes[item.scope]));
		if (item.author) meta.append(el('span', 'nr-author', '요청자 ' + item.author));
		body.append(meta);
		if (item.end) body.append(el('mark', '', item.source.slice(item.start, item.end)));
		body.append(el('p', 'nr-ask', item.prompt));
		const writeButton = (id: string, label: string, fn: (event: MouseEvent) => void, cls = '') => {
			const b = action(id, label, fn, cls);
			if (id !== 'recover') b.dataset.write = '';
			foot.append(b);
			return b;
		};
		const latest = (event?: MouseEvent) => {
			if (stopped || panel.hidden) return;
			const row = api.list().find(row => row.id === item.id);
			if (row) review(row);
			else close(event?.detail === 0);
		};
		const change = (choice: Change, label: string, primary = false, id: string = choice) => {
			writeButton(id, label, event => {
				void write(() => api.change(item, choice), () => latest(event), choice === 'recover');
			}, primary ? 'nr-primary' : '');
		};
		if (unconfirmed) {
			body.append(el('p', 'nr-info', '덱은 저장했습니다. 덱을 다시 쓰지 않고 반영 기록만 확인합니다.'));
			change('recover', '반영 기록 다시 확인', true);
		} else if (state === 'reply' && proposal) {
			compare(doc, body, item, missing ? undefined : api.fields?.(item.segment));
			const notes = proposal.note !== undefined;
			const screen = !!Object.keys(proposal.props ?? {}).length;
			if (!proposal.outcome && (!notes || !screen)) {
				body.append(el('p', 'nr-info', notes ? '화면은 그대로 둡니다.' : '노트는 그대로 둡니다.'));
			}
			const controls = el('div', 'nr-review-actions');
			const dismiss = writeButton('dismiss', '반영 없이 종료', () => {
				controls.remove();
				foot.replaceChildren(el('p', 'nr-info', '이 답변을 요청함에서 지웁니다. 종료하면 되돌릴 수 없습니다.'));
				foot.append(action('keep', '취소', latest));
				change('dismiss', '종료하기', true, 'confirm-dismiss');
				refresh();
				foot.querySelector('button')?.focus();
			});
			if (!missing) writeButton('again', '다시 요청', () => followup(item, false));
			if (!stale && !missing && !proposal.outcome) {
				if (api.path) {
					const studio = writeButton('studio', '화면 비교와 항목 편집', () => mountStudio(api, item, latest));
					meta.after(studio);
				}
				if (screen) change('screen', '화면만 반영', !notes);
				if (notes) change('note', '노트만 반영', !screen);
				if (screen && notes) change('both', '함께 반영', true);
				controls.append(dismiss);
				body.append(controls);
			}
		} else if (state === 'applied') {
			const name = item.applied === 'both' ? '노트와 화면' : item.applied === 'note' ? '노트' : '화면';
			body.append(el('p', 'nr-applied-note', name + ' 내용을 반영했습니다.'));
			if (item.applied !== 'note') body.append(el('p', 'nr-info', '연습을 시작하면 두 창에서 저장한 화면을 엽니다.'));
			if (!missing) foot.append(action('rehearse', item.segment ? '이전 슬라이드부터 연습' : '처음부터 연습', () => {
				close(false);
				api.rehearse(item.segment);
			}, 'nr-primary'));
		} else if (state === 'deleted') {
			body.append(el('p', 'nr-info', '30초 안에 되돌릴 수 있습니다.'));
			change('undo', '삭제 취소', true);
		} else {
			change('delete', state === 'doing' ? '요청 취소' : '요청 삭제');
			if (!stale && !missing) {
				if (state === 'pending') {
					body.append(el('p', 'nr-info', '대기 중인 에이전트가 없으면 보낼 말을 복사해 전달하세요.'));
					writeButton('edit', '요청 수정', () => followup(item, true));
				} else {
					body.append(el('p', 'nr-info', '작업이 멈췄다면 대기로 돌리세요. 이전 작업에서 온 답변은 받지 않습니다.'));
					change('release', '대기로 돌리기');
				}
				const message = el('p', 'nr-copy-status');
				message.setAttribute('role', 'status');
				body.append(message);
				if (api.copy(item)) foot.append(action('copy', '보낼 말 복사', () => { void copy(item, message); }, 'nr-primary'));
			}
		}
		refresh = () => update(reviewIssue(item, api.current()));
		refresh();
	}

	async function copy(item: NoteRequest, status?: HTMLElement) {
		const text = api.copy(item);
		if (!text) return;
		const attempt = ++copyAttempt;
		const active = () => !stopped && attempt === copyAttempt && !busy && !overview() &&
			!box.hasAttribute('data-editing') && (status ? status.isConnected : panel.hidden && pending()?.id === item.id);
		try {
			const clipboard = doc.defaultView?.navigator.clipboard;
			if (!clipboard) throw new Error();
			await clipboard.writeText(text);
			if (!active()) return;
			if (status) status.textContent = '에이전트에게 보낼 말을 복사했습니다.';
			else copyLabel(true);
		} catch {
			if (!active()) return;
			if (!status) review(item);
			const message = status ?? body.querySelector('.nr-copy-status');
			if (!message) return;
			const fallback = el('textarea', 'nr-copy-fallback');
			fallback.setAttribute('aria-label', '에이전트에게 보낼 말');
			fallback.readOnly = true;
			fallback.value = text;
			message.replaceChildren('아래 내용을 복사해 주세요.', fallback);
			fallback.focus();
			fallback.select();
		}
	}

	function sync() {
		header();
		if (busy || panel.hidden) return;
		if (detail) {
			const row = api.list().find(x => x.id === detail?.id);
			if (!row) return close(false);
			if (changed(row, detail)) return review(row);
		}
		refresh();
	}
	panel.addEventListener('compositionstart', () => { ime = true; });
	panel.addEventListener('compositionend', () => { ime = false; });
	panel.onkeydown = (event) => {
		// 답변과 목록을 읽는 중에는 리모컨과 가리기 키를 발표자 창에서 한 번만 처리한다.
		const input = ime || event.isComposing || event.keyCode === 229;
		if (!input && !busy && !composing && presentationKeys.has(event.code) &&
			!(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) return;
		event.stopPropagation();
		if (input || busy) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
		} else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && composing) {
			event.preventDefault();
			panel.querySelector<HTMLButtonElement>('#nr-send')?.click();
		}
	};
	const observer = new MutationObserver(() => {
		if (box.hasAttribute('data-editing') && !panel.hidden) close(false);
		if (!panel.hidden) {
			panel.inert = overview();
			box.inert = true;
		}
		header();
	});
	observer.observe(box, { attributeFilter: ['data-editing'] });
	if (main) observer.observe(main, { attributeFilter: ['data-overview'] });
	const unsubscribe = api.subscribe(sync);
	header();
	return () => {
		stopped = true;
		doc.defaultView?.removeEventListener('beforeunload', warn);
		observer.disconnect();
		resize?.disconnect();
		contents.disconnect();
		unsubscribe();
		if (!panel.hidden) close(false);
		panel.remove();
		open.remove();
		inbox.remove();
		quick.remove();
	};
}
