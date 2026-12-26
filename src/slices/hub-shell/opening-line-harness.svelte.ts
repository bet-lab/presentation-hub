import { mount, unmount } from 'svelte';
import OpeningLine from './OpeningLine.svelte';

// 틀 없이 진행 선만 띄운다. opening-line.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지도, 바뀌면 화면이 다시 읽는 값도 쓸 수 없다.
/** moving 은 `$app/state` 의 대역이 지금 가는 곳을 읽는 자리다. 화면이 처음 읽기 전에 바뀌는 값을 건다 */
export function showOpeningLine(moving: { to(): object | null }) {
	const trip = $state<{ to: object | null }>({ to: null });
	moving.to = () => trip.to;
	const screen = mount(OpeningLine, { target: document.body });
	return { trip, close: () => unmount(screen) };
}
