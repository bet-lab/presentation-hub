import { mount, unmount, type ComponentProps } from 'svelte';
import NewReference from './NewReference.svelte';

type Props = ComponentProps<typeof NewReference>;

// 참고 화면 없이 「참고 추가」만 띄운다. new-reference.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없고, 보던 묶음을 바꾸려면 상태가 필요하다.
export function showNewReference(given: Props) {
	const props = $state({ ...given });
	const screen = mount(NewReference, { target: document.body, props });
	return { close: () => unmount(screen), look: (set: string | undefined) => { props.current = set; } };
}
