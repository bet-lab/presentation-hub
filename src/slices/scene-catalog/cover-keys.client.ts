// 무대 덮개가 받은 키를 가른다. 플레이어의 키는 key 메시지로 넘기고, 허브의 단축키는 허브가 쓴다.
// 한 번의 누름은 key 메시지 하나로만 간다. 한글 입력 상태에서 방향키를 누르면 엔진에 따라 keydown 이 조합 중 표시
// (isComposing, keyCode 229, key 'Process')와 함께 한 번 오거나, 그것과 보통의 keydown 이 함께 두 번 온다.
// 그래서 조합 중 표시는 보지 않고 물리 키(code)로 읽으며, 같은 키를 놓기(keyup) 전에 다시 온 keydown 은 같은 누름으로 본다.
// macOS 는 Cmd 를 누른 동안 놓은 다른 키의 keyup 을 보내지 않는다. 그래서 Cmd 를 놓으면 누른 키의 기록을 모두 비운다.
import type { KeyMessageJson } from './embed.wire.ts';

/** 덮개가 받은 keydown·keyup 에서 읽는 칸(KeyboardEvent 의 일부) */
export type CoverKeyEvent = {
	readonly code: string;
	readonly key: string;
	readonly shiftKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly altKey: boolean;
	readonly repeat: boolean;
	readonly isComposing: boolean;
};

/** keydown 하나의 처리. send 는 플레이어에 보낼 메시지(없으면 null), prevent 는 기본 동작(쪽 굴리기)을 막을지다 */
export type CoverKeyResult = { send: KeyMessageJson | null; prevent: boolean };

export type CoverKeys = {
	down(event: CoverKeyEvent): CoverKeyResult;
	up(event: CoverKeyEvent): void;
	/** 덮개가 초점을 잃었다. 놓기를 못 받은 키도 다음 누름에 다시 넘긴다 */
	reset(): void;
};

/**
 * 덮개가 플레이어에 넘기는 키(물리 키 code). 그 밖의 키는 허브와 브라우저의 것이다. 플레이어가 읽는 키(stage 의 PLAYER_KEYS)와
 * 같은지는 계약 시험이 본다
 */
export const COVER_KEYS: readonly string[] = ['ArrowRight', 'ArrowDown', 'Space', 'PageDown', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'End'];
const PLAYER_KEYS: ReadonlySet<string> = new Set(COVER_KEYS);

const withCommand = (event: CoverKeyEvent): boolean => event.ctrlKey || event.metaKey || event.altKey;

export function createCoverKeys(): CoverKeys {
	// 누르고 아직 놓지 않은 키
	const held = new Set<string>();
	return {
		down: (event) => {
			if (!PLAYER_KEYS.has(event.code) || withCommand(event)) return { send: null, prevent: false };
			// 눌러 둔 채 되풀이되는 키는 버린다(클리커를 누른 채로 두어도 한 칸만 간다)
			if (event.repeat || held.has(event.code)) return { send: null, prevent: true };
			held.add(event.code);
			return { send: { type: 'key', code: event.code, shiftKey: event.shiftKey }, prevent: true };
		},
		up: (event) => {
			if (event.key === 'Meta') held.clear();
			else held.delete(event.code);
		},
		reset: () => held.clear()
	};
}

/** 허브의 단축키(?: 단축키 안내를 연다). 조합 중, 되풀이, Ctrl·Meta·Alt 가 붙은 누름은 아니다 */
export function isHubShortcut(event: CoverKeyEvent): boolean {
	return event.key === '?' && !event.repeat && !event.isComposing && !withCommand(event);
}
