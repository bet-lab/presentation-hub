/** 고르기 화면의 키. 글을 쓰거나 대화창·메뉴가 열린 동안에는 듣지 않는다. 저장만 어느 칸에서나 듣는다. */
import { layered, writing } from './segment-list.client.ts';

type Keys = {
	/** 하나만 크게 보고 있다. full이면 화면 가득이다 */
	big: boolean;
	full: boolean;
	run(name: 'save' | 'undo' | 'redo'): void;
	/** 앞이나 다음 단계로 */
	move(by: 1 | -1): void;
	/** 버전이 있는 앞이나 다음 슬라이드로 */
	slide(by: 1 | -1): void;
	/** 다음이나 앞 버전을 본다 */
	flip(by: 1 | -1): void;
	/** 보고 있는 버전을 쓴다 */
	use(): void;
	open(): void;
	close(): void;
};

const BY_KEY = new Map<string, 1 | -1>([['ArrowRight', 1], ['ArrowLeft', -1]]);
/** 화면 가득 볼 때는 발표 화면과 같은 키로 넘긴다 */
const BY_PRESENTING_KEY = new Map<string, 1 | -1>([
	...BY_KEY, ['ArrowDown', 1], ['PageDown', 1], [' ', 1], ['ArrowUp', -1], ['PageUp', -1]
]);

/** 키를 처리하면 브라우저의 기본 동작을 막는다 */
export function chooserKey(event: KeyboardEvent, keys: Keys): void {
	const at = event.target;
	if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || !(at instanceof Element)) return;
	const { big, full } = keys;
	const by = event.shiftKey ? -1 : 1;
	const command = event.metaKey || event.ctrlKey;
	if (command && event.code === 'KeyS' && !event.shiftKey && !layered(at)) keys.run('save');
	else if (writing(at)) return;
	else if (command) {
		if (event.code !== 'KeyZ') return;
		keys.run(event.shiftKey ? 'redo' : 'undo');
	} else {
		// 단추에 초점이 있으면 스페이스와 엔터는 그 단추의 것이다.
		const held = !full && !!at.closest('button,a,summary');
		const step = full && !(event.key === ' ' && at.closest('button')) ? BY_PRESENTING_KEY.get(event.key) : BY_KEY.get(event.key);
		if (step) keys.move(step);
		else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') keys.slide(event.key === 'ArrowDown' ? 1 : -1);
		else if (event.repeat) return;
		else if (event.code === 'KeyV' && big) keys.flip(by);
		else if (event.key === 'Enter' && big && !held && !(full && at.closest('button'))) keys.use();
		else if (event.code === 'KeyF' && !event.shiftKey) keys[full ? 'close' : 'open']();
		else if (event.key === 'Escape' && full) keys.close();
		else return;
	}
	event.preventDefault();
}
