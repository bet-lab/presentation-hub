import { mount, unmount, type ComponentProps } from 'svelte';
import type { ChosenSlides } from './create-deck.client.ts';
import CreateDeck from './CreateDeck.svelte';

// 목록 없이 새 덱 창만 띄운다. create-deck-window.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showCreateDeck(props: ComponentProps<typeof CreateDeck>) {
	const screen = mount(CreateDeck, { target: document.body, props });
	return { open: (chosen: ChosenSlides | null = null) => screen.show(chosen, document.body), close: () => unmount(screen) };
}
