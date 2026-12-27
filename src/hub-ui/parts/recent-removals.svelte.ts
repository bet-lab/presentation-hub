/** 삭제 알림을 놓쳐도 같은 탭에서 되돌릴 수 있다. 서버의 복구 조건은 알림에서 누를 때와 같다. */
import { SvelteMap } from 'svelte/reactivity';

type Entry = { name: string; restore(): void };
export const recentRemovals = new SvelteMap<string, Entry>();
/** 여럿을 한 번에 지운 줄에 적는 이름의 수와, 이름 하나에 적는 글자 수. 슬라이드 이름은 긴 문장일 수 있다. */
const NAMES = 4;
const LETTERS = 24;

function short(name: string) {
	const letters = Array.from(name);
	return '「' + (letters.length > LETTERS ? letters.slice(0, LETTERS).join('').trimEnd() + '…' : name) + '」';
}

/**
 * 무엇을 지웠는지 적은 글이다. 여럿이면 종류 뒤에 개수를 적어, 이름이 어떻게 생겼든 하나를 지운 줄과 다르다. 첫 이름이 같은 다른 삭제와 가릴 수
 * 있게 앞의 여럿을 적고, 나머지는 개수만 적는다.
 */
export function removedNames(kind: string, names: readonly string[], unit: string) {
	if (names.length < 2) return `${kind} · ${names.join()}`;
	return `${kind} ${names.length}${unit} · ` + names.slice(0, NAMES).map(short).join(', ') + (names.length > NAMES ? ` 외 ${names.length - NAMES}${unit}` : '');
}

/** 같은 대상을 다시 지우면 최신 삭제 한 건만 남긴다. 이전 알림으로 중복 복구할 수 없다. */
export function rememberRemoval(key: string, name: string, run: () => void) {
	const restore = () => {
		if (recentRemovals.get(key)?.restore !== restore) return;
		recentRemovals.delete(key);
		run();
	};
	recentRemovals.set(key, { name, restore });
	return restore;
}
