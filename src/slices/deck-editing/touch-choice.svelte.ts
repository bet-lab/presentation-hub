/**
 * 손가락으로 목록의 슬라이드를 여러 장 고르는 동작. 한 줄을 길게 눌렀다 그대로 떼면 고르기를 시작하고, 고르는 동안에는 누르는 줄마다 더하거나 뺀다.
 * 길게 누른 채 움직이면 옮기기다. 마우스와 펜은 ⌘ 클릭과 Shift 클릭으로 고르므로 여기서 다루지 않는다.
 */
import type { EditorView } from './editor.client.ts';

type Touch = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>;
/** 누르고 있는 손가락은 저절로 조금 흔들린다. 이보다 멀리 가야 옮기는 것으로 본다 */
const SLIP = 10;

export function touchChoice() {
	/** 마지막으로 쓴 것이 손가락인지. 스크린 리더는 누른 기록 없이 누르기만 보내므로 앞의 손가락에 이어진 것으로 본다 */
	let finger = false;
	let from: Touch | null = null;
	let held = false;
	let still = $state(false);
	/** 고르기를 시작해 아직 하나만 고른 줄. 둘부터는 고른 수로 안다 */
	let lone = $state<string | null>(null);
	const active = ({ chosen }: Pick<EditorView, 'chosen'>) => chosen.length > 1 || (lone !== null && chosen[0] === lone);
	return {
		get touching() { return finger; },
		/** 손가락이 누르면 더하거나 빼는 중이다 */
		active,
		/** 손가락으로 집고 아직 움직이지 않았다 */
		get still() { return still; },
		/** 집는 도중에 닿은 다른 손가락은 끌기에도 쓰이지 않는다 */
		press({ pointerType, isPrimary, pointerId, clientX, clientY }: Touch & Pick<PointerEvent, 'pointerType' | 'isPrimary'>) {
			if (!isPrimary) return;
			finger = pointerType === 'touch';
			from = { pointerId, clientX, clientY };
			held = still = false;
		},
		lift() { held = still = finger; },
		/** 끌기의 이동은 다음 프레임에 전해져, 움직이자마자 떼면 오지 않는다. 그래서 손가락의 자리를 직접 본다 */
		move({ pointerId, clientX, clientY }: Touch) {
			if (still && from?.pointerId === pointerId && Math.hypot(clientX - from.clientX, clientY - from.clientY) > SLIP) still = false;
		},
		/** 집은 것을 내려놓는다. 움직이지 않고 떼었으면 true다 */
		release(canceled: boolean) {
			const chose = still && !canceled;
			still = false;
			return chose;
		},
		/** 키보드를 쓰면 하나만 고른 고르기는 끝난다. 키보드로 단추를 누르는 것은 그 줄로 가는 것이다 */
		type({ key }: Pick<KeyboardEvent, 'key'>) {
			if (key === 'Enter' || key === ' ') finger = false;
			lone = null;
		},
		/** 누르기를 무엇으로 볼지. 길게 누른 손가락을 떼면 브라우저가 누르기를 이어 보내기도 한다. 스크린 리더의 누르기는 detail이 0이다 */
		tap(view: Pick<EditorView, 'chosen'>, { detail }: Pick<MouseEvent, 'detail'>): 'ignore' | 'toggle' | 'go' {
			if (!finger) return 'go';
			if (held && detail) return 'ignore';
			return active(view) ? 'toggle' : 'go';
		},
		/** 하나 남은 줄을 다시 눌러 고르기를 끝내는 것인지 */
		ends: ({ chosen }: Pick<EditorView, 'chosen'>, id: string) => lone !== null && chosen.length === 1 && chosen[0] === id && lone === id,
		/** 고른 뒤에 부른다 */
		chose({ chosen }: Pick<EditorView, 'chosen'>) { lone = chosen.length === 1 ? chosen[0] ?? null : null; },
		/** 다른 일로 고른 것이 바뀌면 고르기를 끝낸다. 남겨 두면 나중에 그 줄을 볼 때 고르기가 다시 시작된다 */
		follow({ chosen }: Pick<EditorView, 'chosen'>) { if (chosen.length !== 1 || chosen[0] !== lone) lone = null; },
		end() { lone = null; }
	};
}
