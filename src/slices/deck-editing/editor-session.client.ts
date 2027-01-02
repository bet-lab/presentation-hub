/** 한 덱을 연 한 탭. 저장과 그리기는 같은 확정 이력을 읽지만 임시 그림은 저장 쪽에 보내지 않는다. */
import { planConflict as compare, type MergePlan, type MergeSide } from './conflict-plan.client.ts';
import { joinedNotice, leavesView, mergeDecks, rebaseHistory } from './deck-merge.client.ts';
import { openDeckText, validateDeck, type DeckIssueJson } from './deck.wire.ts';
import { applyEdit, edit, historyOf, redo, stacksOf, startHistory, undo, type EditHistory, type EditJson, type InverseJson } from './edit.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import type { EditorActions, EditorPosition, EditorProps, EditorView, Peek } from './editor.client.ts';
import type { TextStep } from './emphasis.values.ts';
import { propAt, stepsOf } from './inspector.client.ts';
import { isJsonObject } from './props.values.ts';
import { positionOf, samePosition, sameTarget, targetIn } from './editor-position.client.ts';
import { mediaProblem, missingMedia, type AskedMedia } from './editor-clipboard.client.ts';
import { createDeckPreview, type MissingValueJson, type PreviewState, type PreviewTargetJson } from './preview.client.ts';
import { createDeckMedia } from './media.client.ts';
import type { MediaFormats } from './ports.ts';
import { PRESENT_FAILED, sendPresentCopy } from './present-copy.client.ts';
import { playRequest, restPlace } from './playback.client.ts';
import { createSceneMedia } from './scene-media.client.ts';
import { deckUrl, fitsRequest } from './save-api.wire.ts';
import { createDeckSave, TOO_LARGE, UNKNOWN_BASE, type DeckSaveState, type SaveOperation } from './save.client.ts';
import { segmentTitle } from './segment-title.wire.ts';
import { followersOf } from './take-follow.client.ts';
import { sceneIn } from './take-view.client.ts';

export type EditorSnapshot = {
	view: EditorView | null;
	save: DeckSaveState;
	savedAt?: number;
	/** 이 탭이 마지막으로 저장한 판. 바깥에서 읽어 온 판과 구별한다. */
	savedHere?: string;
	canUndo: boolean;
	canRedo: boolean;
	drafting: boolean;
};

type Sources = Pick<EditorProps, 'generation' | 'previews' | 'library' | 'asset'>;
type Options = Sources & Pick<EditorProps, 'id' | 'workspace' | 'position' | 'onposition'> & {
	publish(state: EditorSnapshot): void;
	focus(segment: string | null): void;
	notify: EditorActions['notify'];
	tell?: EditorActions['tell'];
	lost?: EditorActions['lost'];
	keep?: EditorActions['keep'];
	/** 마지막으로 이력의 판에서 되돌린 것을 더는 취소할 수 없다 */
	kept?(): void;
	/** 화면 자료를 새로 읽는다. 끝나기 전에 새 generation이 update로 들어온다 */
	reread?(): Promise<void>;
	/** 재생하는 동안 무대가 지나는 자리다. 프레임마다 부르고, 그치면 null이다 */
	playing?(place: PreviewTargetJson | null): void;
	/** 다른 곳의 편집을 묻지 않고 함께 담았다. notice는 담은 것을 적은 한 문장이다 */
	merged?(notice: string): void;
	request?: typeof fetch;
	/** 허브가 받는 매체의 형식. 주지 않으면 파일의 형식을 가리지 않는다 */
	formats?: MediaFormats;
};

/** 그 칸으로 가면 그 구간들 가운데 빠지는 것이 있는가 */
function losesAny({ deck: { segments } }: InverseJson, ids: readonly string[]) {
	return !Array.isArray(segments) || !ids.every((id) => segments.some((row) => row.id === id));
}
/** 이력의 판에서 되돌리는 연산 */
const RESTORES = new Set<EditJson['kind']>(['restoreDeck', 'restoreSegment']);

/** 한 덱의 저장과 무대, 편집 이력을 함께 관리한다. 탭을 떠날 때 dispose로 전송을 멈춘다. */
export function createEditorSession(options: Options) {
	const { id, workspace, request = fetch } = options;
	let uploaded = false;
	const media = createDeckMedia((url, init) => {
		if (init?.method === 'PUT' && new Headers(init.headers).has('x-deck-media')) uploaded = true;
		return request(url, init);
	}, options.formats);
	const sceneMedia = createSceneMedia(media, request);
	let { generation, previews, library, asset, position } = options;
	let followDesigns = true;
	let history: EditHistory | null = null;
	let warnings: DeckIssueJson[] = [];
	/** 마지막으로 저장을 마친 덱. 그 뒤에 고친 것을 보내는 동안에도 남는다 */
	let stored: DeckJson | null = null;
	let savedAt: number | undefined;
	let savedHere: string | undefined;
	/** 보고 있는 지난 판. history와 저장은 그대로 지금 판이다 */
	let peeked: (Peek & { warnings: DeckIssueJson[] }) | null = null;
	let target: PreviewTargetJson | null = null;
	let chosen: string[] = [];
	let preview: PreviewState | null = null;
	let missing: readonly MissingValueJson[] = [];
	let bridge: ReturnType<typeof createDeckPreview> | null = null;
	let save: DeckSaveState = { label: '저장 중', pending: 0, writable: false, readOnly: false, conflict: null, hold: null, error: null };
	let closed = false;
	let temporary = false;
	let playing: PreviewTargetJson | null = null;
	/** 재생을 멈춰 선 자리. 다른 자리로 가면 버린다 */
	let rested: PreviewTargetJson | null = null;
	let revision = 0;
	let acts = 0;
	let outside = 0;
	let confirming = false;
	const drafts = new Set<symbol>();
	/** 저장이 끝나기를 기다리는 곳. 저장 상태가 바뀔 때마다 다시 본다. */
	const waiting = new Set<() => void>();
	/** 합치면서 건너뛸 칸이 있어 배열 번호 대신 역연산에 자리와 편집을 붙인다. */
	type Step = { order: number; target: PreviewTargetJson | null; op: EditJson };
	let order = 0;
	const steps = new WeakMap<InverseJson, Step>();
	function recorded(inverse: InverseJson) {
		const step = steps.get(inverse);
		if (!step) throw new Error('편집 이력에 연산이 없습니다.');
		return step;
	}
	function last(direction: 'past' | 'future') {
		const top = history && stacksOf(history)[direction];
		return top && recorded(top.step);
	}
	function stands(op: EditJson) {
		for (let item = history && stacksOf(history).past; item; item = item.rest) {
			if (recorded(item.step).op === op) return true;
		}
		return false;
	}
	/** 복원 알림을 닫으려고 이력을 펼치지 않는다. 칸이 빠질 때 복원한 순서와 견준다. */
	let restored: number | null = null;
	function dismissRestore() {
		if (restored === null) return;
		restored = null;
		options.kept?.();
	}
	function dropPast(step: InverseJson, scope: 'one' | 'through') {
		if (restored === null) return;
		const { order } = recorded(step);
		if (order === restored || (scope === 'through' && order > restored)) dismissRestore();
	}
	/** 장면의 커밋을 서버에 묻는 동안의 답. 물었으면 참이다 */
	let asking: Promise<boolean> | null = null;

	/** 고친 내용은 지금 세대에서 그림이 다른 버전에도 적는다 */
	const following = (op: EditJson): EditJson => {
		const segment = op.kind === 'setProps' ? history?.deck.segments.find((row) => row.id === op.id) : undefined;
		return followDesigns && op.kind === 'setProps' && segment?.takes ? { ...op, follow: followersOf(segment, sceneIn(generation)) } : op;
	};

	const saving = createDeckSave({
		id, workspace, request: sceneMedia.request, format: formatDeck,
		onSaved(tag) { savedAt = Date.now(); savedHere = tag; },
		parse(text) {
			const read = openDeckText({ id, text }, generation.sceneMetas);
			return read.ok ? read.deck : null;
		},
		replace(deck) {
			const checked = validateDeck(deck, { id, scenes: generation.sceneMetas });
			const selected = history ? target : position;
			if (!history && selected && !deck.segments.some((row) => row.id === selected.segment)) {
				notify('열려던 슬라이드가 이 덱에 없어 첫 화면을 엽니다.');
			}
			const index = history?.deck.segments.findIndex((row) => row.id === selected?.segment);
			history = startHistory(deck);
			outside++;
			// 합치면서 빠진 복원을 아직 모를 수 있다. 이력을 새로 시작하면 되돌릴 칸이 없으니 여기서 걷는다.
			dismissRestore();
			warnings = checked.ok ? checked.warnings : checked.errors;
			// 바깥 변경은 지금 판의 것이다. 보던 지난 판은 돌아갈 때까지 그대로 둔다.
			if (peeked) publish();
			else show(landing(deck, selected, index), false, false, true);
		},
		merge(base, theirs) {
			if (!history) return null;
			const { sceneMetas } = generation;
			const { deck: mine } = history;
			// 이번 창의 확정 이력에서 같은 칸을 고친 단계만 출발 판까지 거슬러 모은다.
			function localSteps(id: string, at: string, before: string) {
				const path = stepsOf(at);
				if (!path || !history) return;
				const edits: TextStep[][] = [];
				for (let item = stacksOf(history).past; item; item = item.rest) {
					const { op } = recorded(item.step);
					const rows = item.step.deck.segments;
					if (!Array.isArray(rows)) return;
					const old: unknown = rows.find(row => isJsonObject(row) && row.id === id);
					if (!isJsonObject(old) || !isJsonObject(old.props)) return;
					if (op.kind === 'setProps' && op.id === id) {
						if (op.list || op.edits?.at !== at) return;
						edits.push(op.edits.steps);
					} else if (RESTORES.has(op.kind) || op.kind === 'swapScene') return;
					if (propAt(old.props, path) === before) return edits.reverse().flat();
				}
			}
			/** 합친 덱도 편집의 결과처럼 덱 검사를 지나야 한다 */
			const join = (state: DeckJson) => {
				const deck = mergeDecks(base, state, theirs, state === mine ? localSteps : undefined);
				const checked = deck && validateDeck(deck, { id, scenes: sceneMetas });
				return checked?.ok ? checked : null;
			};
			const joined = join(mine);
			return joined && {
				deck: joined.deck,
				accept() {
					if (!history || closed) return;
					const { deck } = joined;
					const index = mine.segments.findIndex((row) => row.id === target?.segment);
					history = rebaseHistory(history, deck, (state) => join(state)?.deck ?? null,
						(before, after) => steps.set(after, recorded(before)), dropPast);
					outside++;
					({ warnings } = joined);
					stored = theirs;
					if (peeked || leavesView(mine, deck, target?.segment ?? null)) publish();
					else show(landing(deck, target, index), false, false, true);
					const notice = joinedNotice(mine, deck, (gone) => {
						const segment = mine.segments.find((row) => row.id === gone);
						return segment ? `「${segmentTitle(segment, sceneMetas.scenes.find((scene) => scene.id === segment.scene))}」` : gone;
					});
					if (notice) options.merged?.(notice);
				}
			};
		},
		publish(next) {
			if (save.writable && !next.writable) {
				revision++;
				cancel();
			}
			save = next;
			if (uploaded && !confirming && save.label === '저장됨') {
				uploaded = false;
				bridge?.stored();
			}
			if (!confirming) publish();
			for (const look of waiting) look();
		}
	});

	/** 화면에 보이는 덱. 지난 판을 보고 있으면 그 판이다 */
	const shown = ({ deck }: EditHistory) => peeked?.deck ?? deck;

	function current(): EditorView {
		if (!history) throw new Error('열린 덱이 없습니다.');
		const deck = shown(history);
		const segment = deck.segments.find((row) => row.id === target?.segment) ?? null;
		const { savedTag } = saving;
		if (savedTag !== null) stored = history.deck;
		return {
			deck, followDesigns, peek: peeked && { ...peeked, now: history.deck }, segment, chosen, target, generation, previews, workspace, asset,
			writable: !closed && save.writable && !peeked, readOnly: save.readOnly,
			warnings: peeked?.warnings ?? warnings, preview, missing, revision, acts, outside, library, savedTag,
			stored: peeked ? { deck: peeked.deck, at: peeked.commit } : stored ? { deck: stored } : undefined
		};
	}

	function publish() {
		if (closed) return;
		options.publish({
			view: history ? current() : null, save, savedAt, savedHere,
			canUndo: save.writable && !peeked && !!last('past'), canRedo: save.writable && !peeked && !!last('future'),
			drafting: drafts.size > 0
		});
	}

	/** 지금 구간이 없어졌는데 함께 고른 것이 남았으면 그 안에 머문다. 고르지 않은 이웃을 대신 고르면 다음 지우기가 그 이웃을 지운다. */
	function landing(deck: DeckJson, wanted: PreviewTargetJson | null, index?: number) {
		const ids = deck.segments.map((row) => row.id);
		const left = ids.filter((row) => chosen.includes(row));
		const near = left.find((row) => ids.indexOf(row) >= (index ?? 0)) ?? left.at(-1);
		return targetIn(deck, near && !(wanted && ids.includes(wanted.segment)) ? { segment: near, beat: 0 } : wanted, index);
	}

	/** 덱에 있는 것만 덱 차례로 적는다. 지금 구간이 그 밖이면 지금 구간 하나다. */
	function keep(deck: DeckJson, ids: readonly string[]) {
		const now = target?.segment;
		const rows = deck.segments.map((row) => row.id).filter((row) => ids.includes(row));
		chosen = now === undefined || rows.includes(now) ? rows : [now];
	}

	/** kept는 편집하던 것이 그대로인 때, outside는 사용자가 아니라 허브 밖의 변경이 옮긴 때다 */
	function show(next: PreviewTargetJson | null, focus = false, kept = false, outside = false) {
		if (closed || !history) return;
		temporary = false;
		rested = null;
		if (!kept) revision++;
		if (!kept && !outside) acts++;
		const deck = shown(history);
		if (next?.segment !== target?.segment) saving.settle();
		target = next;
		keep(deck, chosen);
		const requested = positionOf(deck, next);
		// 지난 판에만 있는 구간을 주소에 남기지 않는다.
		if (!peeked && !samePosition(requested, position)) {
			position = requested;
			options.onposition(requested);
		}
		if (next && bridge) bridge.show(deck, next);
		else preview = null;
		publish();
		if (focus) options.focus(next?.segment ?? null);
	}

	function cancel() {
		if (!temporary || closed) return;
		temporary = false;
		bridge?.cancel();
	}

	function pass(place: PreviewTargetJson | null) {
		playing = place;
		if (!closed) options.playing?.(place);
	}

	/** 재생을 그치고 그 자리를 고칠 수 있는 정지 화면으로 보인다. */
	function rest(place: PreviewTargetJson, completed = false) {
		pass(null);
		if (closed || !history || !target) return;
		// 끝까지 간 범위는 막대 눈금으로 반올림하면 다시 재생할 때 꼬리만 반복된다.
		const next = targetIn(shown(history), completed && 'progress' in place && !('t' in target) ? place : restPlace(target, place));
		show(next, false, sameTarget(next, target), completed);
		rested = next;
	}

	function pause() {
		if (!playing) return false;
		rest(playing);
		return true;
	}

	/** 지금 자리에서 이 슬라이드를 발표처럼 이어서 보인다. 덱은 바꾸지 않는다. 재생할 것이 없으면 false다. */
	function play() {
		if (closed || !history || !bridge || !target) return false;
		const request = playRequest(shown(history), target, rested === target);
		if (!request) return false;
		cancel();
		const start = request.from === null ? { segment: request.segment, t: 0 } : target;
		bridge.play(request, { moved: pass, done: (place) => rest(place, true), cut() { if (playing) pass(null); } });
		pass(start);
		return true;
	}

	function notify(message: string) {
		if (!closed) options.notify(message);
	}

	/** 거절된 연산과 덱을 바꾸지 않는 연산은 저장하거나 이력에 남기지 않는다. 지난 판을 보는 동안의 편집은 모두 여기서 막는다. */
	function changed(result: ReturnType<typeof edit>) {
		if (!history || closed || !save.writable || peeked) return null;
		if (!result.ok) {
			cancel();
			notify(result.errors.map(({ message }) => message).join(' '));
			return null;
		}
		if (formatDeck(history.deck) === formatDeck(result.history.deck)) {
			cancel();
			return null;
		}
		return result;
	}

	type Change = EditJson | 'undo' | 'redo';
	const kindOf = (change: Change): SaveOperation => typeof change === 'string' ? change : change.kind;

	/** 저장 쪽이 받아들인 결과를 이력과 선택에 적는다. */
	function record(result: NonNullable<ReturnType<typeof changed>>, change: Change, next: PreviewTargetJson | null = target, focus = false) {
		const kind = kindOf(change);
		const { deck } = result.history;
		const index = history?.deck.segments.findIndex((row) => row.id === target?.segment);
		const moved = typeof change === 'string' ? last(change === 'undo' ? 'past' : 'future') : null;
		const top = stacksOf(result.history)[change === 'undo' ? 'future' : 'past'];
		if (typeof change !== 'string' && top) steps.set(top.step, { order: ++order, target, op: change });
		if (moved) {
			// 함께 되돌린 이동은 다시 실행할 칸을 남기지 않는다.
			if (top) steps.set(top.step, { ...moved, target });
			if (change === 'undo' && moved.order === restored) dismissRestore();
			next = moved.target;
		}
		history = result.history;
		const op = typeof change === 'string' ? moved?.op : change;
		if (op && RESTORES.has(op.kind)) outside++;
		warnings = result.warnings;
		const landed = landing(deck, next, index);
		// 새 구간만 넣었거나 비율과 맞춤만 바꿨고 고른 자리가 같으면 편집하던 것은 그대로다. 열어 둔 설정 창과 확인 중인 파일이 이어진다.
		const beside = kind === 'duplicate' || kind === 'setCanvas' || kind === 'setFit';
		// 다른 덱의 답을 기다리는 사이에 지난 판을 열었으면 돌아갈 때 보인다.
		if (peeked) publish();
		else show(landed, focus, beside && sameTarget(landed, target));
	}

	function accept(result: ReturnType<typeof edit>, change: Change, next?: PreviewTargetJson | null, focus?: boolean) {
		const ready = changed(result);
		if (!ready) return false;
		// confirm은 publish를 동기로 부른다. 새 덱과 선택까지 모두 맞춘 뒤에 알린다.
		confirming = true;
		try {
			if (!saving.confirm(kindOf(change), ready.history.deck)) {
				cancel();
				return false;
			}
		} finally {
			confirming = false;
		}
		record(ready, change, next, focus);
		return true;
	}

	/** 지난 판을 보이거나 null이면 지금 판으로 돌아간다. 보던 구간이 없는 판이면 segment로, 그것도 없으면 가까운 앞 구간으로 간다. */
	function peek(next: Peek | null, segment?: string) {
		if (closed || !history || (!next && !peeked)) return;
		const before = shown(history).segments.map(({ id }) => id);
		const check = next && validateDeck(next.deck, { id, scenes: generation.sceneMetas });
		peeked = next && { ...next, warnings: check?.ok ? check.warnings : [] };
		const deck = shown(history);
		const ids = deck.segments.map(({ id }) => id);
		const wanted = target?.segment;
		if (wanted === undefined || !ids.includes(wanted)) {
			const near = segment !== undefined && ids.includes(segment) ? segment :
				before.slice(0, Math.max(0, before.indexOf(wanted ?? ''))).findLast((id) => ids.includes(id)) ?? ids[0];
			// 바뀐 것을 다 그린 자리를 보인다
			show(near === undefined ? null : targetIn(deck, { segment: near, beat: Number.MAX_SAFE_INTEGER }));
		} else show(targetIn(deck, target));
	}

	/** 보던 판을 지금 판에 대한 편집 한 단계로 되돌린다. 되돌리지 못하면 보던 판에 머문다. */
	function restore(op: Extract<EditJson, { kind: 'restoreDeck' | 'restoreSegment' }>) {
		const back = peeked;
		peeked = null;
		if (actions.commit(op, target ?? undefined)) {
			restored = last('past')?.order ?? null;
			return true;
		}
		peeked = back;
		publish();
		return false;
	}

	async function ask() {
		try {
			await options.reread?.();
			return true;
		} catch {
			notify('컴포넌트가 커밋됐는지 확인하지 못해 그대로 두었습니다. 다시 시도하세요.');
			return false;
		} finally {
			asking = null;
		}
	}

	const unstored = (ref: string) => media.chosen(ref) || sceneMedia.unsure(ref);

	const actions: EditorActions = {
		current, notify, cancel,
		async migrate(deck, ids) { return bridge?.migrate(deck, ids); },
		tell(message, problem) {
			if (!closed) (options.tell ?? options.notify)(message, problem);
		},
		followDesigns(enabled) {
			followDesigns = enabled;
			publish();
		},
		withCommit(run) {
			if (!asking && (generation.commit || !options.reread)) {
				run();
				return;
			}
			asking ??= ask();
			void asking.then((known) => { if (known && !closed) run(); });
		},
		unsent: media.unsent,
		unstored,
		saveProblem() {
			if (save.error && saving.unsure) return { kind: 'unknown' };
			const reason = save.error ?? save.hold;
			if (reason) return { kind: 'refused', reason };
			return save.conflict === null ? null : { kind: 'conflict', reason: '다른 곳에서 바뀐 내용을 먼저 확인하세요.' };
		},
		freshId: () => crypto.randomUUID(),
		draft() {
			const key = Symbol('draft');
			drafts.add(key);
			publish();
			return () => { if (drafts.delete(key)) publish(); };
		},
		keep(cell, text) {
			if (!closed) options.keep?.(cell, text);
		},
		lost(label, text, cell) {
			if (!closed) options.lost?.(label, text, cell);
		},
		formats: options.formats,
		async media(file, signal, kind) {
			if (closed || !save.writable) return { ok: false, message: '이 덱은 읽기 전용입니다.' };
			if (peeked) return { ok: false, message: '이력을 보고 있어 파일을 넣지 않았습니다.' };
			const selected = revision;
			const result = await media.select(file, signal, kind);
			if (closed || signal?.aborted || selected !== revision) return { ok: false, message: '파일 선택을 취소했습니다.' };
			return result;
		},
		async saved(signal, recheck) {
			if (recheck) {
				if (!await actions.saved(signal)) return false;
				const tag = saving.savedTag;
				await saving.refresh();
				return !signal.aborted && !closed && tag !== null && saving.savedTag === tag && save.writable;
			}
			return new Promise<boolean>((resolve) => {
				const look = () => {
					const done = saving.savedTag !== null;
					// 저장할 수 없게 된 편집에는 늘 까닭이 붙는다. 까닭 없이 닫힌 것은 다시 읽거나 두 덱을 옮기는 동안이라 끝나기를 기다린다.
					if (!done && !closed && !signal.aborted && !save.error && save.conflict === null) return;
					waiting.delete(look);
					signal.removeEventListener('abort', look);
					resolve(done && !closed && !signal.aborted);
				};
				waiting.add(look);
				signal.addEventListener('abort', look);
				void saving.flush();
				look();
			});
		},
		async presentCopy(signal) {
			const tag = saving.remote();
			const url = deckUrl({ id, workspace });
			if (!history || !tag || !url || closed) return { ok: false, message: PRESENT_FAILED };
			return sendPresentCopy({ url, text: formatDeck(history.deck), tag, signal, request: media.request });
		},
		select(wanted, focus) {
			if (!history || closed || !shown(history).segments.some((row) => row.id === wanted.segment)) return;
			const next = targetIn(shown(history), wanted);
			const same = sameTarget(next, target);
			if (!same || playing) show(next, focus, same);
			else {
				cancel();
				if (focus) options.focus(wanted.segment);
			}
		},
		choose(ids, wanted, focus) {
			if (!history || closed) return;
			const deck = shown(history);
			const next = wanted && deck.segments.some((row) => row.id === wanted.segment) ? targetIn(deck, wanted) : target;
			const before = chosen.join();
			chosen = next ? [...ids, next.segment] : [];
			const same = sameTarget(next, target);
			if (!same || playing) {
				show(next, focus, same);
				if (same && chosen.join() !== before) acts++;
				return;
			}
			cancel();
			keep(deck, chosen);
			if (chosen.join() !== before) acts++;
			publish();
			if (focus) options.focus(next?.segment ?? null);
		},
		paste(op, insteadOf) {
			if (!history || !save.writable || peeked || closed) return '지금은 붙여넣을 수 없습니다.';
			const { sceneMetas } = generation;
			let base = history;
			if (insteadOf) {
				// 중간에 되돌린 덱을 저장하거나 보여 주지 않는다. 새 값도 저장할 수 있을 때만 이력을 갈아 끼운다.
				if (last('past')?.op !== insteadOf) return '붙여넣은 뒤 내용이 바뀌었습니다.';
				const prior = undo(history, sceneMetas);
				if (!prior.ok) return '붙여넣기 전의 내용을 확인할 수 없습니다.';
				base = prior.history;
			}
			const result = edit(base, following(op), sceneMetas);
			if (!result.ok) return result.errors.map(({ message }) => message).join(' ');
			// 이어진 구간과 다른 디자인에 따라간 값까지 센다.
			if (!fitsRequest(formatDeck(result.history.deck))) return TOO_LARGE;
			return accept(result, op) ? '' : '바뀐 내용이 없습니다.';
		},
		commit(op, wanted, focus) {
			if (closed || !history || !save.writable) return false;
			if (op.kind === 'insert') sceneMedia.inserted(op.props);
			return accept(edit(history, following(op), generation.sceneMetas), op, wanted, focus);
		},
		async transfer(change, send, wanted, focus) {
			// 지난 판을 보는 동안에는 앞서 옮긴 것을 되돌리는 알림에서만 온다. 바뀌는 덱을 보이게 지금 판으로 돌아간다.
			peek(null);
			if (closed || !history) return 'failed';
			const { sceneMetas } = generation;
			const before = history.deck;
			const undoing = change.kind === 'undo';
			if (undoing && !last('past')) return 'reset';
			const result = undoing ? undo(history, sceneMetas) : edit(history, change, sceneMetas);
			// 뒤의 편집을 되돌리면 받는 덱에서만 구간이 빠진다. 저장된 태그는 내용이 같으면 같아 이것으로만 가린다.
			if (undoing && result.ok && formatDeck(result.history.deck) !== formatDeck(change.to)) return 'changed';
			const ready = changed(result);
			if (!ready) return 'failed';
			const after = ready.history.deck;
			// 함께 되돌린 이동을 다시 실행하면 이 덱에서만 빠진다. 남은 다시 실행 칸은 모두 그 뒤의 편집이라 함께 비운다.
			const kept = undoing ? { ...ready, history: historyOf(after, { past: stacksOf(ready.history).past, future: null }) } : ready;
			const done = await saving.transfer(after, (tag) => send({ tag, before, after }), () => record(kept, change.kind === 'undo' ? 'undo' : change, wanted, focus));
			return done ? 'done' : 'failed';
		},
		stands,
		takeBack(op) {
			if (last('past')?.op !== op) return false;
			peek(null);
			return step('undo');
		},
		forget(ids) {
			if (!history) return;
			// 지금에서 가까운 것이 마지막 칸이다. 구간이 빠지는 칸 가운데 가장 가까운 것까지, 앞의 칸을 모두 거둔다.
			const { deck, past, future } = history;
			const back = past.findLastIndex((step) => RESTORES.has(recorded(step).op.kind) && losesAny(step, ids)) + 1;
			const ahead = future.findLastIndex((step) => losesAny(step, ids)) + 1;
			history = { deck, past: past.slice(back), future: future.slice(ahead) };
			if (back) dropPast(past[back - 1], 'through');
			publish();
		},
		preview(op, wanted = target ?? undefined) {
			if (closed || !history || !bridge || !wanted || (op && (!save.writable || peeked))) return false;
			const result = op ? applyEdit(history.deck, op, generation.sceneMetas) : null;
			if (result && !result.ok) {
				cancel();
				return false;
			}
			const deck = result?.deck ?? shown(history);
			const next = targetIn(deck, wanted);
			if (!next || next.segment !== wanted.segment) return false;
			temporary = true;
			bridge.preview(deck, next);
			return true;
		}
	};

	function step(direction: 'undo' | 'redo', focus = false) {
		if (!history || closed || !save.writable || !last(direction === 'undo' ? 'past' : 'future')) return false;
		return accept((direction === 'undo' ? undo : redo)(history, generation.sceneMetas), direction, target, focus);
	}

	/** 고르는 동안 편집이나 바깥 판이 바뀔 수 있어 보여 줄 때와 보낼 때 모두 세 판을 새로 읽는다. */
	function prepareMerge(number: number) {
		const sides = saving.outside(number, 'merge');
		if (!sides || !history || closed) return null;
		const { before, mine, after } = sides;
		const blocked = saving.mergeProblem(number) ?? (peeked ? '지난 판을 보는 동안에는 합칠 수 없습니다.' :
			navigator.onLine === false ? '연결이 끊겼습니다. 다시 연결한 뒤 합쳐 주세요.' : null);
		const plan: MergePlan = blocked ? { choices: [], combined: [], blocked, resolve: () => null } :
			compare(before, mine, after, { sceneOf: sceneIn(generation), commit: generation.commit ?? null });
		if (sides.reselected && !plan.blocked) {
			// 직전 선택을 모두 골라도 그때 승인한 내용을 되찾을 수 없으면 묻지 않고 버릴 칸이 있다는 뜻이다.
			const previous = plan.resolve(new Map(plan.choices.map(({ key }) => [key, 'mine'])));
			if (!previous || formatDeck(previous) !== formatDeck(mine)) {
				return { plan: { choices: [], combined: [], blocked: UNKNOWN_BASE, resolve: () => null }, after };
			}
		}
		return { plan, after };
	}

	/** 이 충돌 번호가 아직 유효할 때만 사람이 고를 항목을 준다. */
	function planConflict(number: number): MergePlan | null {
		return prepareMerge(number)?.plan ?? null;
	}

	/** 고른 판을 검사하고 저장을 시작하면 null이다. 거절한 경우에는 내 덱을 그대로 두고 까닭을 준다. */
	function resolveConflict(number: number, picks: ReadonlyMap<string, MergeSide>): string | null {
		const ready = prepareMerge(number);
		if (!ready) return '덱이 또 바뀌었습니다. 취소하고 다시 확인해 주세요.';
		const { plan, after } = ready;
		if (plan.blocked) return plan.blocked;
		const deck = plan.resolve(picks);
		if (!deck) return '겹친 변경 사항을 모두 골라 주세요.';
		const checked = validateDeck(deck, { id, scenes: generation.sceneMetas });
		if (!checked.ok) return checked.errors.map(({ message }) => message).join(' ');
		// 바깥 판에서 합친 판까지를 한 칸으로 남긴다. 합치기 전 이력으로 돌아가면 바깥에서 한 편집도 사라진다.
		const op = { kind: 'restoreDeck', deck: checked.deck } as const;
		const result = edit(startHistory(after), op, generation.sceneMetas);
		if (!result.ok) return result.errors.map(({ message }) => message).join(' ');
		return saving.saveMerge(number, result.history.deck, () => {
			if (closed || !history) return;
			const index = history.deck.segments.findIndex((row) => row.id === target?.segment);
			dismissRestore();
			outside++;
			stored = result.history.deck;
			warnings = result.warnings;
			if (formatDeck(after) === formatDeck(stored)) history = startHistory(stored);
			else {
				history = result.history;
				steps.set(history.past[0], { order: ++order, target, op });
			}
			if (peeked) publish();
			else show(landing(stored, target, index));
		});
	}

	function disconnect() {
		bridge?.dispose();
		bridge = null;
		preview = null;
		missing = [];
		temporary = false;
	}

	return {
		actions, saving, step, peek, restore, play, pause, running: () => playing !== null, chosen: media.chosen, unsaved: media.unsaved, takeBack: actions.takeBack,
		planConflict, resolveConflict,
		/** 지난 판을 보는 동안에도 지금 판을 준다. */
		now: () => current().peek?.now ?? current().deck,
		mediaProblem: (asked: AskedMedia, signal: AbortSignal) =>
			mediaProblem(deckUrl({ id, workspace }) ?? '', asked, request, signal),
		missingMedia: (hashes: readonly string[], signal: AbortSignal) =>
			missingMedia(deckUrl({ id, workspace }) ?? '', hashes, request, signal),
		connect(frame: HTMLIFrameElement) {
			if (closed) return;
			disconnect();
			const link = createDeckPreview({
				frame, generation, files: media.unsaved,
				publish(state) {
					if (closed || bridge !== link) return;
					preview = state;
					publish();
				},
				missed(next) {
					if (closed || bridge !== link) return;
					missing = next;
					publish();
				}
			});
			bridge = link;
			if (history && target) link.show(shown(history), target);
			return () => { if (bridge === link) disconnect(); };
		},
		retryPreview() { bridge?.retry(); },
		update(sources: Sources) {
			if (closed) return;
			const changed = sources.generation.id !== generation.id;
			if (!changed && sources.library === library && sources.asset === asset && sources.previews === previews) return;
			({ generation, previews, library, asset } = sources);
			if (changed) {
				disconnect();
				revision++;
				if (history) {
					const check = validateDeck(history.deck, { id, scenes: generation.sceneMetas });
					warnings = check.ok ? check.warnings : check.errors;
				}
				// 새 장면으로 읽을 수 없는 판은 그리지 않는다. 이력이 그 판을 다시 연다.
				if (peeked && !validateDeck(peeked.deck, { id, scenes: generation.sceneMetas }).ok) peek(null);
				// 저장을 보내는 중이면 조회가 그 뒤로 밀린다. 새 무대와 판 번호는 기다리지 않고 바로 알린다.
				publish();
				return saving.refresh('scenes');
			}
			publish();
		},
		navigate(next: EditorPosition | null) {
			if (closed || samePosition(next, position)) return;
			position = next;
			if (history) show(targetIn(shown(history), next));
		},
		dispose() {
			closed = true;
			revision++;
			disconnect();
			saving.dispose();
			media.dispose();
			for (const look of waiting) look();
		}
	};
}

export type EditorSession = ReturnType<typeof createEditorSession>;
