import { mount, unmount, type ComponentProps } from 'svelte';
import ExperimentDialog from './ExperimentDialog.svelte';

// 메뉴 없이 실험 창만 띄운다. experiment-dialog.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showExperiment(props: ComponentProps<typeof ExperimentDialog>) {
	const screen = mount(ExperimentDialog, { target: document.body, props });
	return () => unmount(screen);
}
