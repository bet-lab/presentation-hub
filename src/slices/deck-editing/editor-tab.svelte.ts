import { onMount, untrack } from 'svelte';
import { toast } from 'svelte-sonner';
import type { EditorCommand, EditorProps } from './editor.client.ts';
import { bindEditorKeys } from './editor-keys.client.ts';
import { createEditorSession, type EditorSnapshot } from './editor-session.client.ts';

type Controls = {
	root(): HTMLElement | undefined;
	focus(id: string | null): void;
	insert(): void;
	addBeat(): void;
};

/** 사본과 덱 id에 묶여 있다. 조회·저장 중에도 컴포넌트와 편집 중인 칸은 유지한다. */
export function openEditorTab(props: EditorProps, controls: Controls) {
	let snapshot = $state.raw<EditorSnapshot | null>(null);
	let notice = $state('');
	let offline = $state(false);
	let dirty = false;
	let disposed = false;
	let decks = props.decks;
	let reconnected = props.reconnected;
	let command = props.command?.serial;
	let generation = props.generation;
	let previews = props.previews;
	const failure = 'deck-save-' + crypto.randomUUID();

	// 배선이 건넨 장면과 미리보기 입력은 세대당 한 번만 프록시에서 풀어 플레이어에 넘긴다.
	const sources = () => ({
		generation: $state.snapshot(generation), previews: $state.snapshot(previews),
		library: props.library, asset: props.asset
	});
	let input = sources();
	const session = createEditorSession({
		id: props.id, workspace: props.workspace, ...input, position: props.position,
		onposition: (position) => props.onposition(position),
		notify: (message) => { notice = message; },
		focus: controls.focus,
		publish(state) {
			if (disposed) return;
			if (state.view?.revision !== snapshot?.view?.revision) notice = '';
			snapshot = state;
			const changed = state.save.pending > 0;
			if (dirty !== changed) {
				dirty = changed;
				props.ondirty?.(dirty);
			}
		}
	});

	function run(name: EditorCommand) {
		if (disposed || !snapshot?.view) return;
		if (name === 'undo' || name === 'redo') {
			session.step(name, !!document.activeElement?.closest('[data-editor-list]'));
		} else if (name === 'save') {
			if (snapshot.save.error) void session.saving.retry();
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
			event.preventDefault();
			event.returnValue = true;
		}, { signal });
		void session.saving.refresh();
		return () => {
			disposed = true;
			events.abort();
			session.dispose();
			toast.dismiss(failure);
			if (dirty) props.ondirty?.(false);
		};
	});

	$effect(() => {
		const root = controls.root();
		if (root) return bindEditorKeys(root, session, run);
	});

	$effect(() => {
		const next = props.generation;
		const values = props.previews;
		const library = props.library;
		const asset = props.asset;
		const changed = generation.id !== next.id;
		const refresh = props.decks !== decks;
		const reconnect = props.reconnected !== reconnected;
		decks = props.decks;
		reconnected = props.reconnected;
		untrack(() => {
			if (changed || previews !== values) {
				generation = next;
				previews = values;
				input = sources();
			}
			session.update({ ...input, library, asset });
			if (reconnect) void session.saving.retry();
			else if (refresh && !changed) void session.saving.refresh();
		});
	});

	$effect(() => {
		const position = props.position;
		untrack(() => session.navigate(position));
	});

	$effect(() => {
		const next = props.command;
		if (!next || next.serial === command || !snapshot?.view) return;
		command = next.serial;
		untrack(() => run(next.name));
	});

	// 같은 실패의 안내는 한 장만 둔다. 재시도해도 스스로 닫히지 않고 실패를 확인한 사람에게 복구를 알린다.
	const failureText = $derived(offline ? '연결이 끊겼습니다.' : snapshot?.save.error ?? null);
	const resolved = $derived(snapshot?.save.label === '저장됨' ? '편집 내용을 확인했습니다.' :
		snapshot?.save.conflict != null ? '연결이 복구됐습니다. 바깥 변경을 확인해 주세요.' : null);
	let failed = false;
	$effect(() => {
		const message = failureText;
		if (message) {
			failed = true;
			toast.error(message, {
				id: failure, duration: Infinity, closeButton: true,
				action: offline ? undefined : {
					label: '다시 시도',
					onClick(event) {
						event.preventDefault();
						if (!disposed) void session.saving.retry();
					}
				}
			});
		} else if (failed && resolved) {
			failed = false;
			if (untrack(() => toast.getActiveToasts().some((item) => item.id === failure))) {
				toast.message(resolved, { id: failure, action: undefined, duration: Infinity, closeButton: true });
			}
		}
	});

	return {
		session, run,
		get snapshot() { return snapshot; },
		get offline() { return offline; },
		get notice() { return notice; },
		dismiss() { notice = ''; }
	};
}
