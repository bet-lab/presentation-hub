export type KeyCommand = 'next' | 'prev' | 'first' | 'last' | 'presenter';

// code 를 먼저 본다. 한글 자판에서도 KeyP 는 KeyP 다.
export function commandForKey(e: { key: string; code: string }): KeyCommand | null {
	switch (e.code) {
		case 'ArrowRight':
		case 'ArrowDown':
		case 'Space':
		case 'PageDown':
			return 'next';
		case 'ArrowLeft':
		case 'ArrowUp':
		case 'PageUp':
			return 'prev';
		case 'Home':
			return 'first';
		case 'End':
			return 'last';
		case 'KeyP':
			return 'presenter';
		default:
			return null;
	}
}
