import { describe, expect, it } from 'vitest';
import { createCoverKeys, isHubShortcut, type CoverKeyEvent } from './cover-keys.client.ts';

const key = (code: string, more: Partial<CoverKeyEvent> = {}): CoverKeyEvent => ({
	code,
	key: code,
	shiftKey: false,
	ctrlKey: false,
	metaKey: false,
	altKey: false,
	repeat: false,
	isComposing: false,
	...more
});

describe('createCoverKeys', () => {
	it('플레이어의 키는 code 와 shiftKey 를 담은 key 메시지 하나로 넘기고 기본 동작을 막는다', () => {
		const keys = createCoverKeys();
		for (const code of ['ArrowRight', 'ArrowDown', 'Space', 'PageDown', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'End']) {
			expect(keys.down(key(code, { shiftKey: code === 'Space' })), code).toEqual({
				send: { type: 'key', code, shiftKey: code === 'Space' },
				prevent: true
			});
			keys.up(key(code));
		}
	});

	it('플레이어의 키가 아니면 보내지 않고 막지도 않는다(허브의 단축키와 브라우저가 쓴다)', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('KeyA', { key: 'a' }))).toEqual({ send: null, prevent: false });
		expect(keys.down(key('Slash', { key: '?', shiftKey: true }))).toEqual({ send: null, prevent: false });
		expect(keys.down(key('Tab'))).toEqual({ send: null, prevent: false });
	});

	it('Ctrl·Meta·Alt 를 함께 누른 키는 브라우저와 운영체제의 것이라 넘기지 않는다', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('ArrowLeft', { metaKey: true }))).toEqual({ send: null, prevent: false });
		expect(keys.down(key('ArrowLeft', { ctrlKey: true }))).toEqual({ send: null, prevent: false });
		expect(keys.down(key('ArrowLeft', { altKey: true }))).toEqual({ send: null, prevent: false });
	});

	it('눌러 둔 채 되풀이되는 키(repeat)는 버린다. 쪽 굴리기는 막는다', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('ArrowRight')).send).not.toBeNull();
		expect(keys.down(key('ArrowRight', { repeat: true }))).toEqual({ send: null, prevent: true });
		expect(keys.down(key('ArrowRight', { repeat: true }))).toEqual({ send: null, prevent: true });
	});

	it('한 번 누르는 동안(keyup 전) 같은 키의 keydown 이 두 번 와도 한 번만 넘긴다. 조합 중 표시가 붙은 쪽이 먼저 와도 같다', () => {
		const keys = createCoverKeys();
		const composing = key('ArrowRight', { key: 'Process', isComposing: true });
		expect(keys.down(composing).send).toEqual({ type: 'key', code: 'ArrowRight', shiftKey: false });
		expect(keys.down(key('ArrowRight'))).toEqual({ send: null, prevent: true });
		keys.up(key('ArrowRight'));
		// 놓은 뒤 다시 누르면 새로 넘긴다
		expect(keys.down(key('ArrowRight')).send).toEqual({ type: 'key', code: 'ArrowRight', shiftKey: false });
	});

	it('조합 중 표시만 붙은 keydown 하나로 오는 엔진에서도 그 키를 한 번 넘긴다', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('ArrowLeft', { key: 'Process' })).send).toEqual({
			type: 'key',
			code: 'ArrowLeft',
			shiftKey: false
		});
		keys.up(key('ArrowLeft', { key: 'Process' }));
		expect(keys.down(key('ArrowLeft', { key: 'Process' })).send).not.toBeNull();
	});

	it('초점이 떠나 keyup 을 못 받았어도 reset 뒤에는 다시 넘긴다', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('End')).send).not.toBeNull();
		expect(keys.down(key('End')).send).toBeNull();
		keys.reset();
		expect(keys.down(key('End')).send).not.toBeNull();
	});

	it('방향키를 누른 채 Cmd 를 누르고 방향키를 놓으면(macOS 는 그 keyup 을 보내지 않는다) Cmd 를 놓은 뒤의 누름을 넘긴다', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('ArrowRight')).send).not.toBeNull();
		keys.down(key('MetaLeft', { key: 'Meta', metaKey: true }));
		// ArrowRight 의 keyup 은 오지 않는다
		keys.up(key('MetaLeft', { key: 'Meta' }));
		expect(keys.down(key('ArrowRight')).send).toEqual({ type: 'key', code: 'ArrowRight', shiftKey: false });
		// 오른쪽 Cmd 도 같다
		keys.down(key('MetaRight', { key: 'Meta', metaKey: true }));
		keys.up(key('MetaRight', { key: 'Meta' }));
		expect(keys.down(key('ArrowRight')).send).not.toBeNull();
	});

	it('처음부터 Cmd 와 함께 누른 키는 누른 키로 적지 않으므로, Cmd 를 놓은 뒤의 누름도 넘긴다', () => {
		const keys = createCoverKeys();
		keys.down(key('MetaLeft', { key: 'Meta', metaKey: true }));
		expect(keys.down(key('ArrowRight', { metaKey: true }))).toEqual({ send: null, prevent: false });
		keys.up(key('MetaLeft', { key: 'Meta' }));
		expect(keys.down(key('ArrowRight')).send).not.toBeNull();
	});

	it('다른 키는 서로의 누름에 걸리지 않는다', () => {
		const keys = createCoverKeys();
		expect(keys.down(key('ArrowRight')).send).not.toBeNull();
		expect(keys.down(key('ArrowLeft')).send).not.toBeNull();
	});
});

describe('isHubShortcut', () => {
	it('? 는 허브의 단축키다. 조합 중이거나 되풀이되거나 Ctrl·Meta·Alt 가 붙으면 아니다', () => {
		expect(isHubShortcut(key('Slash', { key: '?', shiftKey: true }))).toBe(true);
		expect(isHubShortcut(key('Slash', { key: '?', shiftKey: true, repeat: true }))).toBe(false);
		expect(isHubShortcut(key('Slash', { key: '?', shiftKey: true, metaKey: true }))).toBe(false);
		expect(isHubShortcut(key('Slash', { key: '?', shiftKey: true, isComposing: true }))).toBe(false);
		expect(isHubShortcut(key('Slash', { key: '/' }))).toBe(false);
		expect(isHubShortcut(key('ArrowRight'))).toBe(false);
	});
});
