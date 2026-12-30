/** 시험에서 덮개만 띄우고, Svelte 부모처럼 준비된 그림과 표시를 바꾼다. */
import { flushSync, mount, unmount, type ComponentProps } from 'svelte';
import PicturePicker from './PicturePicker.svelte';

type Props = ComponentProps<typeof PicturePicker>;

/** 입력한 차례를 보존하기 위해 DOM을 동기 갱신하고 마칠 때 문서에서 내린다. */
export function showPicker(given: Props) {
	const props = $state({ ...given });
	const screen = mount(PicturePicker, { target: document.body, props });
	let closing: Promise<void> | undefined;
	flushSync();
	return {
		change: (next: Partial<Props>) => flushSync(() => { Object.assign(props, next); }),
		close: () => closing ??= unmount(screen)
	};
}
