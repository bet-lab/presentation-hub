import { describe, expect, it } from 'vitest';
import { KeyPress } from './deck.model.ts';
import { KeyCode } from './deck.values.ts';
import { playKey } from './input.client.ts';
import type { PlaybackEventJson } from './ports.ts';

// 허브가 넘긴 키를 재생의 사건으로 읽어 넣는다. 키의 뜻(keyCommand)은 재생의 포트이고, 여기서는 가짜다.

const press = (code: string): KeyPress => new KeyPress(KeyCode.of(code));

describe('playKey', () => {
	it('키의 code 를 되풀이 아님으로 keyCommand 에 넘기고, 돌려받은 사건을 그대로 넣는다', () => {
		const asked: unknown[] = [];
		const fed: PlaybackEventJson[] = [];
		const event: PlaybackEventJson = { next: true };
		playKey(
			press('PageDown'),
			(key) => {
				asked.push(key);
				return event;
			},
			(e) => fed.push(e)
		);
		expect(asked).toEqual([{ code: 'PageDown', repeat: false }]);
		expect(fed).toEqual([event]);
		expect(fed[0]).toBe(event);
	});

	it('keyCommand 가 null 이면 아무것도 넣지 않는다', () => {
		const fed: PlaybackEventJson[] = [];
		playKey(
			press('Home'),
			() => null,
			(e) => fed.push(e)
		);
		expect(fed).toEqual([]);
	});
});
