import { flushSync, mount, unmount } from 'svelte';
import UnusedScenes from './UnusedScenes.svelte';

/** 덱에 없는 슬라이드 구역을 본문(<main>) 안에 띄운다. unused-screen.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다. */
export function showUnused(events: EventTarget & { close(): void }) {
	const target = document.createElement('main');
	target.tabIndex = -1;
	document.body.append(target);
	const screen = mount(UnusedScenes, { target, props: {
		listUrl: '/unused', removalUrl: '/removals', eventsUrl: '/events', openEvents: () => events, view: { get: () => null },
		picture: (id: string, tag: string) => `/${id}/${encodeURIComponent(tag)}`
	} });
	flushSync();
	return { target, close: async () => { await unmount(screen); target.remove(); } };
}
