import { mount, tick, unmount, type ComponentProps } from 'svelte';
import AskAgent from './AskAgent.svelte';

type Props = ComponentProps<typeof AskAgent>;

/** 창을 닫았다가 다시 열거나, 열린 채로 목록 알림이 도착하는 경우를 확인한다. */
export function showAskAgent(given: Props) {
	const props = $state({ ...given });
	const screen = mount(AskAgent, { target: document.body, props });
	return {
		close: () => unmount(screen),
		show(next: Props) {
			Object.assign(props, next);
			return tick();
		}
	};
}
