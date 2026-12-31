/** 실제 Svelte 부모처럼 요청을 띄우고 편집기의 그림이 바뀌는 시점을 제어한다. */
import { flushSync, mount, tick, unmount } from 'svelte';
import { createPinDraft } from './pin-draft.svelte.ts';
import type { PinView } from './pin.client.ts';
import type { RequestTargetJson } from './request.wire.ts';
import TargetData from './TargetData.svelte';

export function showTarget(target: RequestTargetJson, historical = false) {
	const root = document.createElement('div');
	const screen = mount(TargetData, { target: root, props: { target, historical, href: (n) => historical ? null : '?mark=' + n } });
	flushSync();
	return { root, close: () => unmount(screen) };
}

export function prepareDraft(initial: PinView, selected?: RequestTargetJson) {
	let view = $state.raw(initial);
	const draft = createPinDraft({ get view() { return view; }, ready: true, stageAllowed: true, picture: true, selected });
	return { draft, tick, change: (next: PinView) => { view = next; } };
}
