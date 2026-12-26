/** 단위 시험이 새 덱을 시작하는 창을 띄운다. */
import { mount, unmount, type ComponentProps } from 'svelte';
import StartDeck from './StartDeck.svelte';

export function showStartDeck(props: ComponentProps<typeof StartDeck>) {
	const target = document.createElement('div');
	document.body.append(target);
	const shown = mount(StartDeck, { target, props });
	return {
		open: () => { shown.show(target); },
		close: async () => { await unmount(shown); target.remove(); }
	};
}
