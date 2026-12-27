import { describe, expect, it } from 'vitest';
import { readKeyPress, type KeyEventJson } from './key-press.wire.ts';
import { DECKS, LIBRARY, REQUESTS, SCENES, SLIDES } from './pages.values.ts';
import { shortcutFor } from './shortcut.decide.ts';
import {
	ModifierKeyLabel,
	OPEN_PALETTE,
	OPEN_SHORTCUT_TABLE,
	SHELL_SHORTCUTS,
	TOGGLE_SIDEBAR,
	shortcutsOf
} from './shortcuts.values.ts';

const press = (more: Partial<KeyEventJson>): KeyEventJson => ({
	key: '',
	code: '',
	metaKey: false,
	ctrlKey: false,
	altKey: false,
	shiftKey: false,
	isComposing: false,
	place: 'page',
	...more
});

const hit = (more: Partial<KeyEventJson>) => shortcutFor(readKeyPress(press(more)), SHELL_SHORTCUTS);

describe('명령 팔레트 열기', () => {
	it('⌘K 와 Ctrl+K 로 연다', () => {
		expect(hit({ key: 'k', code: 'KeyK', metaKey: true })).toBe(OPEN_PALETTE);
		expect(hit({ key: 'k', code: 'KeyK', ctrlKey: true })).toBe(OPEN_PALETTE);
	});

	it('글자 키는 event.code 로 읽어 한글 입력 상태에서도 연다', () => {
		expect(hit({ key: 'ㅏ', code: 'KeyK', metaKey: true })).toBe(OPEN_PALETTE);
		expect(hit({ key: 'ㅏ', code: 'KeyK', ctrlKey: true })).toBe(OPEN_PALETTE);
	});

	it('수정자 단축키는 입력 칸, 열린 층, 사이드바 안에서도 듣는다', () => {
		for (const place of ['field', 'layer', 'sidebar'] as const) {
			expect(hit({ key: 'k', code: 'KeyK', metaKey: true, place }), place).toBe(OPEN_PALETTE);
		}
	});

	it('Shift 나 Alt 를 더하거나 수정자 없이 누른 K 는 팔레트를 열지 않는다', () => {
		expect(hit({ key: 'K', code: 'KeyK', metaKey: true, shiftKey: true })).toBeNull();
		expect(hit({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true })).toBeNull();
		expect(hit({ key: 'k', code: 'KeyK' })).toBeNull();
	});

	it('한글 조합 중에는 듣지 않는다', () => {
		expect(hit({ key: 'Process', code: 'KeyK', metaKey: true, isComposing: true })).toBeNull();
	});
});

describe('단축키 표 열기', () => {
	it('? 는 event.key 로 읽는다. ? 를 치려고 누른 Shift 는 수정자로 보지 않는다', () => {
		expect(hit({ key: '?', code: 'Slash', shiftKey: true })).toBe(OPEN_SHORTCUT_TABLE);
		// 자판마다 ? 의 물리 키가 다르다
		expect(hit({ key: '?', code: 'Minus', shiftKey: true })).toBe(OPEN_SHORTCUT_TABLE);
		expect(hit({ key: '/', code: 'Slash' })).toBeNull();
	});

	it('한글 조합 중에는 듣지 않는다', () => {
		expect(hit({ key: '?', code: 'Slash', shiftKey: true, isComposing: true })).toBeNull();
		expect(hit({ key: 'Process', code: 'Slash', shiftKey: true })).toBeNull();
	});

	it('입력 칸·편집 가능한 요소, 대화창·명령 팔레트, 사이드바 안에서는 듣지 않는다', () => {
		for (const place of ['field', 'layer', 'sidebar'] as const) {
			expect(hit({ key: '?', code: 'Slash', shiftKey: true, place }), place).toBeNull();
		}
	});

	it('⌘·Ctrl·Alt 와 함께 누른 것은 한 글자 단축키로 보지 않는다', () => {
		expect(hit({ key: '?', code: 'Slash', shiftKey: true, metaKey: true })).toBeNull();
		expect(hit({ key: '?', code: 'Slash', shiftKey: true, ctrlKey: true })).toBeNull();
		expect(hit({ key: '?', code: 'Slash', shiftKey: true, altKey: true })).toBeNull();
	});
});

describe('사이드바 접기·펴기', () => {
	// 사이드바 부품은 key 가 b 인 ⌘B·Ctrl+B 만 듣는다. 틀은 같은 물리 키의 나머지(한글 입력 상태, Caps Lock)를 듣는다
	it('한글 입력 상태(ㅠ)와 Caps Lock(B)의 ⌘B·Ctrl+B 는 틀이 듣는다', () => {
		expect(hit({ key: 'ㅠ', code: 'KeyB', metaKey: true })).toBe(TOGGLE_SIDEBAR);
		expect(hit({ key: 'ㅠ', code: 'KeyB', ctrlKey: true })).toBe(TOGGLE_SIDEBAR);
		expect(hit({ key: 'B', code: 'KeyB', metaKey: true })).toBe(TOGGLE_SIDEBAR);
		expect(hit({ key: 'B', code: 'KeyB', ctrlKey: true })).toBe(TOGGLE_SIDEBAR);
	});

	it('key 가 b 인 누름은 부품이 들으므로 틀은 고르지 않는다(한 번 누르면 한 번만 바뀐다)', () => {
		expect(hit({ key: 'b', code: 'KeyB', metaKey: true })).toBeNull();
		expect(hit({ key: 'b', code: 'KeyB', ctrlKey: true })).toBeNull();
	});

	it('부품처럼 입력 칸, 열린 층, 사이드바 안에서도 듣는다', () => {
		for (const place of ['field', 'layer', 'sidebar'] as const) {
			expect(hit({ key: 'ㅠ', code: 'KeyB', metaKey: true, place }), place).toBe(TOGGLE_SIDEBAR);
		}
	});

	it('Shift 나 Alt 를 더한 것, 수정자 없는 것, 한글 조합 중인 것은 듣지 않는다', () => {
		expect(hit({ key: 'B', code: 'KeyB', metaKey: true, shiftKey: true })).toBeNull();
		expect(hit({ key: 'ㅠ', code: 'KeyB', ctrlKey: true, altKey: true })).toBeNull();
		expect(hit({ key: 'ㅠ', code: 'KeyB' })).toBeNull();
		expect(hit({ key: 'Process', code: 'KeyB', metaKey: true, isComposing: true })).toBeNull();
	});
});

describe('표에 없는 키', () => {
	it('표에 없는 키는 고르지 않는다', () => {
		expect(hit({ key: 'k', code: 'KeyK' })).toBeNull();
		expect(hit({ key: 'ㅏ', code: 'KeyK' })).toBeNull();
		expect(hit({ key: 'Escape', code: 'Escape' })).toBeNull();
		expect(hit({ key: 'p', code: 'KeyP', metaKey: true })).toBeNull();
	});

	it('표를 비우면 아무 키도 고르지 않는다', () => {
		expect(shortcutFor(readKeyPress(press({ key: 'k', code: 'KeyK', metaKey: true })), [])).toBeNull();
	});
});

describe('단축키 표', () => {
	it('페이지마다 그 페이지의 단축키를 찾는다. 어느 페이지에서나 틀의 단축키 셋을 듣는다', () => {
		expect(shortcutsOf(DECKS)).toEqual([OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR]);
		expect(shortcutsOf(SLIDES)).toEqual([OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR]);
		expect(shortcutsOf(SCENES)).toEqual([OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR]);
		expect(shortcutsOf(null)).toEqual([OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR]);
	});

	it('줄마다 이름과 누를 키를 보인다. 수정자 글자는 Apple 기기에서 ⌘, 그 밖에서 Ctrl 이다', () => {
		const apple = ModifierKeyLabel.forPlatform('MacIntel');
		const other = ModifierKeyLabel.forPlatform('Win32');
		expect(SHELL_SHORTCUTS.map((s) => [s.label, s.keys(apple)])).toEqual([
			['명령 팔레트 열기', ['⌘', 'K']],
			['단축키 표 열기', ['?']],
			['사이드바 접기·펴기', ['⌘', 'B']]
		]);
		expect(SHELL_SHORTCUTS.map((s) => s.keys(other))).toEqual([['Ctrl', 'K'], ['?'], ['Ctrl', 'B']]);
	});

	it('키 표시 하나에 넣을 때는 Apple 기기에서 붙여 적고, 그 밖에서 + 로 잇는다', () => {
		expect(OPEN_PALETTE.text(ModifierKeyLabel.forPlatform('MacIntel'))).toBe('⌘K');
		expect(OPEN_PALETTE.text(ModifierKeyLabel.forPlatform('Win32'))).toBe('Ctrl+K');
		expect(OPEN_SHORTCUT_TABLE.text(ModifierKeyLabel.forPlatform('Win32'))).toBe('?');
	});

	it('Apple 기기는 Mac, iPhone, iPad 의 플랫폼 이름으로 가른다', () => {
		for (const platform of ['MacIntel', 'macOS', 'iPhone', 'iPad']) expect(ModifierKeyLabel.forPlatform(platform).text, platform).toBe('⌘');
		for (const platform of ['Win32', 'Linux x86_64', '']) expect(ModifierKeyLabel.forPlatform(platform).text, platform).toBe('Ctrl');
	});
});

it('요청 본문의 /는 요청 검색만 연다', () => {
	const slash = readKeyPress(press({ key: '/', code: 'Slash' }));
	expect(shortcutFor(slash, shortcutsOf(REQUESTS))?.label).toBe('요청 검색');
});

it('참고 본문에서만 / 로 참고 검색에 초점을 옮긴다', () => {
	const search = (more: Partial<KeyEventJson>) =>
		shortcutFor(readKeyPress(press({ key: '/', code: 'Slash', ...more })), shortcutsOf(LIBRARY));
	expect(search({})?.label).toBe('참고 검색');
	for (const place of ['field', 'layer', 'sidebar'] as const) expect(search({ place })).toBeNull();
	expect(search({ isComposing: true })).toBeNull();
	expect(hit({ key: '/', code: 'Slash' })).toBeNull();
});
