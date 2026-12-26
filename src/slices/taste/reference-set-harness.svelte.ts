/** 묶음 줄을 실제로 띄워 단추와 펴진 설명을 읽는다. */
import { mount, tick, unmount } from 'svelte';
import { vi } from 'vitest';
import ReferenceSet from './ReferenceSet.svelte';

const member = (item: string) => ({ item });
const groups: { id: string; name: string; about: [string, string][]; members: { item: string }[] }[] = [
	{ id: 'screens', name: '차트 화면', about: [['독자', '연구자'], ['와우', '큰 숫자']], members: ['a', 'b', 'c'].map(member) },
	{ id: 'covers', name: '표지', about: [], members: [] }
];

/** 고른 묶음을 하나 정해 띄운다. */
export async function showGroups(active?: string) {
	const toggle = vi.fn();
	const copy = vi.fn();
	const target = document.body.appendChild(document.createElement('div'));
	const screen = mount(ReferenceSet, { target, props: { groups, group: groups.find(({ id }) => id === active), toggle, copy } });
	await tick();
	return {
		target, toggle, copy,
		chips: Array.from(target.querySelectorAll<HTMLButtonElement>('[role="group"] button')),
		stop() { void unmount(screen); target.remove(); }
	};
}
