import { mount, unmount, type Component, type ComponentProps } from 'svelte';
import { setSidebar } from '$hub-ui/ui/sidebar/context.svelte.ts';
import CommandPalette from './CommandPalette.svelte';
import { shareEditor } from './editor-commands.svelte.ts';

type Props = ComponentProps<typeof CommandPalette>;

/** 팔레트가 읽는 틀의 값(사이드바, 열린 편집기)을 걸고 그린다 */
const Framed: Component<Props> = (internals, props) => {
	setSidebar({ open: () => true, setOpen: () => {} });
	shareEditor();
	return CommandPalette(internals, props);
};

// 틀 없이 팔레트만 연 채로 띄운다. command-palette.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없고, 사이드바의 값은 .svelte.ts 만 걸 수 있다.
export function showPalette(given: Omit<Props, 'open'>) {
	const props = $state({ ...given, open: true });
	const screen = mount(Framed, { target: document.body, props });
	return { close: () => unmount(screen), turn: (open: boolean) => { props.open = open; } };
}
