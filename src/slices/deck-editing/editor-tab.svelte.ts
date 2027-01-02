import { onMount, tick, untrack } from 'svelte';
import { toast } from 'svelte-sonner';
import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { leaveToast } from '$hub-ui/parts/toast-focus.ts';
import { madeWith, ratioName } from './deck-ratio.client.ts';
import type { Clipped } from './editor-clipboard.client.ts';
import type { EditorActions, EditorCommand, EditorProps, SaveProblem } from './editor.client.ts';
import { bindEditorKeys, type Overview, type StageKeys } from './editor-keys.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';
import type { DeckJson } from './format.wire.ts';
import { shelf } from './picture-shelf.svelte.ts';
import {
	cellList, cellText, createDraftStore, draftBrowser, sortLeftovers, type DraftCell, type DraftStore, type KeptDraft, type Leftover, type ResumedDraft
} from './kept-drafts.client.ts';
import { NOTHING_TO_PLAY } from './playback.client.ts';
import { openPresent } from './present-link.client.ts';
import type { MediaFormats } from './ports.ts';
import type { PreviewTargetJson } from './preview.client.ts';
import { REMOVED } from './removal.svelte.ts';
import { chooseAll } from './segment-list.client.ts';
import { MERGED } from './segment-merge.svelte.ts';
import { segmentName, segmentReference } from './segment-reference.client.ts';
import { LANGUAGE_NOTICE, showLanguage, themeLanguages } from './theme-languages.svelte.ts';

type Controls = {
	root(): HTMLElement | undefined;
	locked(): boolean;
	focus(id: string | null): void;
	insert(): void;
	addBeat(): void;
	browse?(step: -1 | 0 | 1): void;
	/** 무대가 맡는 키의 일 */
	stage?: StageKeys;
	/** 허브가 받는 매체의 형식. 매체를 넣지 않는 화면은 없다 */
	formats?: MediaFormats;
	/** 무대를 덮은 전체 보기. 보이지 않는 무대를 재생하지 않고, 단축키는 전체 보기에 보이는 것만 고친다 */
	overview?(): Overview | null;
	fromHere?(current?: boolean): void;
	/** 보던 지난 판에서 지금 판으로 돌아간다 */
	leave(): void;
	/** 되돌리거나 다시 실행했다 */
	stepped?(): void;
};

/** 서버에 묻는 일이 0.4초를 넘길 때만 진행을 알린다. */
function checking(id: string, text: string) {
	const timer = setTimeout(() => showWorking(id, text), 400);
	return () => {
		clearTimeout(timer);
		hideResult(id);
	};
}

/** 클립보드에 담은 것을 알린다. 이어진 구간을 일부만 담았으면 모두 고를 수 있게 한다. */
export function showClipped(actions: EditorActions, { message, all }: Clipped) {
	showResult(message, { id: 'deck-clip', ...(all && { action: { label: '모두 고르기', run: () => chooseAll(actions, all) } }) });
}

/** 비율이 다른 덱에서 와 모양 그대로 놓은 구간을 알린다. 그사이 지운 구간은 다시 그리지 않는다. */
export function showReshaped(actions: EditorActions, ids: string[], canvas: DeckJson['canvas']) {
	const redraw = () => {
		const { deck, writable } = actions.current();
		const left = deck.segments.filter((row) => row.canvas && ids.includes(row.id)).map(({ id }) => id);
		if (writable && left.length) actions.commit({ kind: 'setFit', keep: [], redraw: left });
	};
	showResult(`${madeWith(ratioName(canvas))} 슬라이드라 모양 그대로 가운데에 놓았습니다.`, {
		id: 'deck-ratio', action: { label: '다시 그리기', run: redraw }
	});
}

/** 무대와 슬라이드 메뉴에서 같은 선택을 복사한다. */
export const copySlides = (actions: EditorActions) =>
	copyReference(segmentReference(actions.current(), location.origin + location.pathname));

/** 에이전트 대화에 붙여 넣을 글을 담는다. */
export async function copyReference(text: string) {
	try {
		await navigator.clipboard.writeText(text);
		showResult('주소를 복사했습니다. 에이전트 대화에 붙여넣으세요.', { id: 'deck-clip' });
	} catch {
		showFailure('주소를 클립보드에 담지 못했습니다.', () => void copyReference(text));
	}
}

/** 사본과 덱 id에 묶여 있다. 조회·저장 중에도 컴포넌트와 편집 중인 칸은 유지한다. */
export function openEditorTab(read: () => EditorProps, controls: Controls) {
	const languages = themeLanguages();
	let snapshot = $state.raw<EditorSnapshot | null>(null);
	/** 재생하는 동안 무대가 지나는 자리 */
	let playing = $state.raw<PreviewTargetJson | null>(null);
	let notice = $state('');
	let lost = $state.raw<{ label: string; text: string; cell?: DraftCell }[]>([]);
	let kept = $state.raw<KeptDraft[]>([]);
	let resuming = $state.raw<ResumedDraft | null>(null);
	let resumes = $state(0);
	/** 이어서 쓸 칸을 열지 못한 글. 복사만 하게 한다 */
	let stuck = $state.raw<string[]>([]);
	let drafts: DraftStore | null = null;
	let offline = $state(false);
	let dirty = false;
	let pinDraft = false;
	/** 칸을 떠나지 않은 글과 쓰던 핀도 아직 저장되지 않았다. */
	function updateDirty() {
		const changed = pinDraft || !!snapshot && (snapshot.save.pending > 0 || snapshot.drafting);
		if (dirty === changed) return;
		dirty = changed;
		read().ondirty?.(dirty);
	}
	let disposed = false;
	const initial = read();
	let decks = initial.decks;
	let saved = initial.saved;
	let reconnected = initial.reconnected;
	let command = initial.command?.serial;
	let generation = initial.generation;
	let previews = initial.previews;
	let failure = '';

	// 배선이 건넨 장면과 미리보기 입력은 세대당 한 번만 프록시에서 풀어 플레이어에 넘긴다.
	const sources = () => ({
		generation: $state.snapshot(generation), previews: $state.snapshot(previews),
		library: read().library, asset: read().asset
	});
	let input = sources();
	const session = createEditorSession({
		id: initial.id, workspace: initial.workspace, ...input, position: initial.position, formats: controls.formats,
		onposition: (position) => read().onposition(position),
		notify: (message) => { notice = message; },
		tell,
		lost: (label, text, cell) => { lost = [...lost, { label, text, cell }]; },
		keep(cell, text) {
			const deck = session.now();
			const name = text && cell.segment !== null && segmentName({ ...session.actions.current(), deck }, cell.segment);
			drafts?.keep(cell, name || '', text && { ...text, list: cellList(deck, cell) }, snapshot?.save.pending ? cellText(deck, cell) : null);
		},
		kept: () => hideResult('deck-restore'),
		playing: (place) => { playing = place; },
		async reread() {
			const done = checking('take-commit', '컴포넌트가 커밋됐는지 확인하는 중입니다.');
			try {
				await read().reread?.();
			} finally {
				done();
			}
		},
		merged: (message) => showResult(message, { id: 'deck-merged' }),
		focus: controls.focus,
		publish(state) {
			if (disposed) return;
			if (state.view?.revision !== snapshot?.view?.revision) notice = '';
			snapshot = state;
			updateDirty();
			if (!state.save.pending) drafts?.saved();
		}
	});

	function run(name: EditorCommand) {
		if (disposed || !snapshot?.view) return;
		// 덱을 바꾸지 않아 장면을 조작하거나 핀을 찍는 동안에도 연다.
		if (name === 'present' || name === 'presentAll') {
			// 재생 중이면 새 탭이 보던 위치를 읽기 전에 시간축을 멈춘다.
			session.pause();
			if (snapshot.view.deck.runs?.length && controls.fromHere) return controls.fromHere(name === 'present');
			if (name === 'present' && snapshot.view.segment?.skip && controls.fromHere) return controls.fromHere();
			void openPresent(session.actions, name === 'present' ? 'here' : 'start');
			return;
		}
		if (name !== 'save' && controls.locked()) return;
		if ((name === 'play' || name === 'addBeat') && controls.overview?.()) return;
		if (name === 'play') {
			if (!session.pause() && !session.play() && !snapshot.view.preview?.error) showResult(NOTHING_TO_PLAY, { id: 'deck-play' });
		} else if (name === 'undo' || name === 'redo') {
			session.step(name, !!document.activeElement?.closest('[data-editor-list],[data-slide-grid]'));
			controls.stepped?.();
		} else if (name === 'save') {
			if (snapshot.save.error || !snapshot.save.writable) void session.saving.retry();
			else void session.saving.flush();
		} else if (snapshot.view.writable) {
			if (name === 'insert') controls.insert();
			else controls.addBeat();
		}
	}

	onMount(() => {
		offline = !navigator.onLine;
		const events = new AbortController();
		const { signal } = events;
		window.addEventListener('offline', () => { offline = true; }, { signal });
		// 셸이 online과 알림 재연결을 모두 reconnected로 전달한다.
		window.addEventListener('online', () => { offline = false; }, { signal });
		window.addEventListener('beforeunload', (event) => {
			if (!dirty) return;
			void session.saving.flush();
			event.preventDefault();
			event.returnValue = true;
		}, { signal });
		drafts = createDraftStore({ deck: initial.id, workspace: initial.workspace, browser: draftBrowser(), publish: (left) => { kept = left; } });
		window.addEventListener('storage', ({ key }) => drafts?.changed(key), { signal });
		// 닫히거나 뒤로 가는 탭은 모으는 시간을 기다려 주지 않는다.
		window.addEventListener('pagehide', () => drafts?.flush(), { signal });
		void session.saving.refresh();
		// 외부 변경이 풀렸거나 서버가 복구됐다는 알림은 없다. 잠겼거나 읽지 못한 동안에만 묻는 probe를 보이는 탭에서 주기와 초점 때 부른다.
		const check = () => {
			if (document.visibilityState === 'visible') void session.saving.probe();
			else {
				void session.saving.flush();
				drafts?.flush();
				session.pause();
			}
		};
		const timer = window.setInterval(check, 5000);
		window.addEventListener('focus', check, { signal });
		document.addEventListener('visibilitychange', check, { signal });
		return () => {
			disposed = true;
			clearInterval(timer);
			events.abort();
			session.dispose();
			drafts?.dispose();
			hideResult('deck-clip');
			hideResult('deck-cut');
			hideResult('deck-ratio');
			hideResult(LANGUAGE_NOTICE);
			hideResult('element-spread');
			hideResult('deck-restore');
			hideResult('deck-draft');
			hideResult('deck-merged');
			hideResult(MERGED);
			hideResult('deck-play');
			hideResult(REMOVED);
			if (failure) clearFailure(failure);
			if (dirty) read().ondirty?.(false);
		};
	});

	$effect(() => {
		const root = controls.root();
		if (!root) return;
		return bindEditorKeys(
			root, session, run, controls.locked, () => checking('deck-paste', '그림을 확인하는 중입니다.'),
			(result) => showClipped(session.actions, result), (ids, canvas) => showReshaped(session.actions, ids, canvas), controls.leave, controls.browse,
			controls.stage, controls.overview, (language) => void showLanguage(languages, session.actions, language)
		);
	});

	// 지난 판을 보는 동안에는 다시 그릴 수 없다. 눌러도 아무 일 없는 단추를 남기지 않는다.
	const peeking = $derived(!!snapshot?.view?.peek);
	$effect(() => {
		if (peeking) hideResult('deck-ratio');
	});

	$effect(() => {
		const props = read();
		const next = props.generation;
		const values = props.previews;
		const library = props.library;
		const asset = props.asset;
		const changed = generation.id !== next.id;
		const refresh = props.decks !== decks;
		const heard = props.saved !== saved ? props.saved : null;
		const reconnect = props.reconnected !== reconnected;
		decks = props.decks;
		saved = props.saved;
		reconnected = props.reconnected;
		untrack(() => {
			if (changed || previews !== values) {
				generation = next;
				previews = values;
				input = sources();
			}
			session.update({ ...input, library, asset });
			if (reconnect) {
				void session.saving.retry();
				shelf.retry();
			} else if (refresh && !changed) void session.saving.refresh();
			else if (heard && !changed) void session.saving.heard(heard.tag);
		});
	});

	$effect(() => {
		const position = read().position;
		untrack(() => session.navigate(position));
	});

	$effect(() => {
		const next = read().command;
		if (!next || next.serial === command || !snapshot?.view) return;
		command = next.serial;
		untrack(() => run(next.name));
	});

	// 같은 실패의 안내는 한 장만 둔다. 재시도해도 스스로 닫히지 않고 실패를 확인한 사람에게 복구를 알린다.
	const failureText = $derived(offline ? '연결이 끊겼습니다.' : snapshot?.save.error ?? null);
	const resolved = $derived(snapshot?.save.label === '저장됨' ? '편집 내용을 확인했습니다.' :
		snapshot?.save.conflict != null ? '연결이 복구됐습니다. 다른 곳에서 바뀐 내용을 확인해 주세요.' : null);
	let failed = false;
	let told = '';
	$effect(() => {
		const message = failureText;
		if (message) {
			if (failure && message !== failure) clearFailure(failure);
			failure = message;
			failed = true;
			showFailure(message, retrySave);
		} else if (resolved && !failed) {
			// 복구를 알린 뒤에 다른 상태로 바뀌었으면 앞의 안내는 더 맞지 않는다.
			if (failure && resolved !== told) clearFailure(failure);
		} else if (resolved) {
			failed = false;
			told = resolved;
			if (untrack(() => toast.getActiveToasts().some((item) => item.id === failure))) {
				toast.message(resolved, { id: failure, action: undefined, duration: Infinity, closeButton: true });
			}
		}
	});

	/** 저장이 끝날 때까지 알림을 두고 그 자리에서 결과를 알린다. */
	function retrySave(event?: Event) {
		event?.preventDefault();
		if (!disposed) void session.saving.retry();
	}

	/** 다시 시도해도 풀리지 않는 충돌은 고를 단추가 있는 배너로 데려간다. 휴대폰에서 목록을 보면 배너가 화면 밖에 있다. */
	async function showConflict() {
		leaveToast();
		await tick();
		controls.root()?.querySelector<HTMLElement>('[data-save-banner] button')?.focus();
	}

	/** 저장하지 못해 멈춘 일은 떠 있는 저장 실패 알림에 적는다. 따로 띄우면 다시 시도할 단추를 가리고, 저장된 뒤에도 남는다. */
	function tell(message: string, problem?: SaveProblem) {
		if (!problem) {
			showResult(message, { id: 'deck-cut' });
			return;
		}
		hideResult('deck-cut');
		// 복구를 알린 안내가 남아 있으면 그것을 바꾼다. 새로 띄우면 앞의 안내를 걷을 길이 없다.
		failure = failureText ?? (failure || 'deck-unsaved');
		failed = true;
		if (problem.kind === 'conflict') showFailure(message, () => void showConflict(), '확인하기', failure);
		else showFailure(message, retrySave, '다시 시도', failure);
	}

	const leftovers = $derived.by(() => {
		const view = snapshot?.view;
		const found = view && kept.length ? sortLeftovers(kept, view.peek?.now ?? view.deck, Date.now()) : { rows: [], settled: [] };
		return { ...found, rows: found.rows.map((row): Leftover => stuck.includes(row.draft.key) ? { ...row, state: 'gone' } : row) };
	});
	$effect(() => {
		for (const draft of leftovers.settled) drafts?.drop(draft);
	});

	/** 그 구간과 칸을 열고 쓰던 글을 넣는다. 칸이 받을 때까지는 적어 둔 것을 지우지 않는다. */
	async function resume(draft: KeptDraft) {
		if (snapshot?.view?.peek) controls.leave();
		if (!snapshot?.view?.writable) return;
		const { segment, at, text, origin } = draft;
		if (segment !== null && snapshot.view.segment?.id !== segment) session.actions.select({ segment, beat: 0 });
		const given: ResumedDraft = {
			segment, at, text, origin,
			taken() {
				resuming = null;
				void tick().then(() => {
					drafts?.flush();
					drafts?.drop(draft);
				});
			}
		};
		resuming = given;
		resumes++;
		await tick();
		await tick();
		if (resuming !== given) return;
		resuming = null;
		stuck = [...stuck, draft.key];
	}
	function discard(draft: KeptDraft) {
		drafts?.drop(draft);
		showResult('쓰던 글을 버렸습니다.', { id: 'deck-draft', action: { label: '되돌리기', run: () => drafts?.restore(draft) } });
	}

	return {
		session, run, resume, discard,
		/** 닫힌 탭에서 확정하지 못하고 남은 글 */
		get leftovers() { return leftovers.rows; },
		get resuming() { return resuming; },
		/** 이어서 쓰러 간 횟수. 늘면 이력을 닫고 접힌 속성을 펼친다 */
		get resumes() { return resumes; },
		pinDirty(value: boolean) { pinDraft = value; updateDirty(); },
		get snapshot() { return snapshot; },
		get playing() { return playing; },
		get offline() { return offline; },
		get notice() { return notice; },
		get lost() { return lost; },
		dismiss() { notice = ''; },
		forget(entry: { text: string; cell?: DraftCell }) {
			lost = lost.filter((item) => item !== entry);
			if (entry.cell) drafts?.keep(entry.cell, '', null);
		}
	};
}
