import type { KeyPress } from './deck.model.ts';
import type { KeyCommand, PlaybackEventJson } from './ports.ts';

// 허브가 넘긴 키를 재생의 사건으로 읽어 넣는다. 키가 무엇을 할지는 재생의 keyCommand 가 정한다. 허브의 덮개는 누른 채 되풀이되는
// 키를 넘기지 않으므로(scene-catalog 의 cover-keys) 넘어온 키는 늘 한 번 누른 것이다.

/** 키의 사건을 얻어 넣는다. 사건이 없는 키(null)면 아무것도 하지 않는다 */
export function playKey(press: KeyPress, command: KeyCommand, feed: (event: PlaybackEventJson) => void): void {
	const event = command({ code: press.key.text, repeat: false });
	if (event !== null) feed(event);
}
