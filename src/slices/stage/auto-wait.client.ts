import type { StageEffects } from './effects.client.ts';

// 자동 진행의 대기 하나. 때가 되면 넘기는 일(go)을 부른다. 대기를 붙드는 까닭마다 풀 때 하는 일이 다르다.
// - freeze(주석 도구): 시간은 그대로 흐른다. 그사이 때가 됐으면 풀자마자 넘긴다.
// - cover(화면 가리기, 요청 적기): 풀면 처음부터 다시 센다. 걷자마자 넘어가지 않게 한다.
// - pause(확대): 남은 시간을 적어 두고 멈춘다. 풀면 남은 만큼만 더 기다린다.

export type AutoWait = {
	/** 앞 대기를 버리고 ms 를 센다 */
	start(ms: number, go: () => void): void;
	/** 대기를 버린다. 붙든 까닭은 다음 대기에도 남는다 */
	stop(): void;
	freeze(on: boolean): void;
	cover(on: boolean): void;
	pause(on: boolean): void;
};

/** left 는 더 기다릴 시간(ms)이다. 0 이면 붙들려 있는 동안 때가 됐다 */
type Pending = { readonly ms: number; readonly go: () => void; left: number };

export function createAutoWait(effects: Pick<StageEffects, 'now' | 'after'>): AutoWait {
	let pending: Pending | null = null;
	/** 세고 있는 타이머와 세기 시작한 때 */
	let timer: { readonly cancel: () => void; readonly since: number } | null = null;
	const held = new Set<'freeze' | 'cover' | 'pause'>();

	const halt = (): void => {
		timer?.cancel();
		timer = null;
	};
	const due = (current: Pending): void => {
		if (held.size > 0) {
			current.left = 0;
			return;
		}
		pending = null;
		current.go();
	};
	const run = (): void => {
		const current = pending;
		halt();
		if (current === null || held.has('pause')) return;
		if (current.left <= 0) return due(current);
		timer = {
			since: effects.now(),
			cancel: effects.after(current.left, () => {
				timer = null;
				due(current);
			})
		};
	};
	/** 붙든 것이 달라졌으면 true 다 */
	const mark = (why: 'freeze' | 'cover' | 'pause', on: boolean): boolean => {
		if (held.has(why) === on) return false;
		if (on) held.add(why);
		else held.delete(why);
		return true;
	};

	return {
		start: (ms, go) => {
			pending = { ms, go, left: ms };
			run();
		},
		stop: () => {
			halt();
			pending = null;
		},
		freeze: (on) => {
			// 가린 동안이면 걷을 때 다시 센다
			if (mark('freeze', on) && !on && !held.has('cover') && pending?.left === 0) run();
		},
		cover: (on) => {
			if (!mark('cover', on) || on || pending === null) return;
			// 확대해 붙들어 둔 남은 시간은 가렸다 걷어도 그대로다. 그 전에 때가 됐으면 처음부터 센다
			if (!held.has('pause') || pending.left === 0) pending.left = pending.ms;
			run();
		},
		pause: (on) => {
			if (!mark('pause', on)) return;
			if (on && timer !== null && pending !== null) pending.left = Math.max(1, pending.left - (effects.now() - timer.since));
			if (on) halt();
			else run();
		}
	};
}
