import { mount, unmount } from 'svelte';
import type { ExperimentMode } from './experiment.wire.ts';
import WorkspaceMenu from './WorkspaceMenu.svelte';

// 머리줄 없이 작업 공간 메뉴만 띄운다. experiment-dialog.test.ts 만 부른다. 명령 팔레트처럼 밖에서 창을 바꾸려면 상태가 필요하다.
export function showWorkspaceMenu(name: string, mode: ExperimentMode) {
	const props = $state({ workspace: { name, branch: name }, alignEnd: true, mode });
	const screen = mount(WorkspaceMenu, { target: document.body, props });
	return { close: () => unmount(screen), turn: (next: ExperimentMode) => { props.mode = next; } };
}
