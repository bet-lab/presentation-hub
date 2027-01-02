import { flushSync, getContext, onDestroy, mount as mountComponent, unmount, type Component } from 'svelte';
import type { Mount, MountedScene, ObjectAt, SceneInput } from './contract.ts';

const HOLD = Symbol('presentation-hub.hold');
const OBJECTS = Symbol('presentation-hub.objects');

// 장면 인스턴스마다 하나. mount·update 가 도는 동안에만 열린다.
// fault 는 닫힌 때 부른 hold 의 잘못이다. 그 장면의 다음 update 가 이것으로 실패한다
type HoldRegistry = { open: boolean; pending: Promise<void>[]; fault: Error | null };

// 컴포넌트를 만들 때 불러 그 인스턴스의 등록 함수를 얻는다.
// 돌려받은 함수는 그 인스턴스의 mount·update 가 도는 동안(그 안에서 도는 효과 포함)에만 부른다.
// 닫힌 때 부르면 그 자리에서 던지지 않고 그 장면의 등록부에 잘못을 적는다. flushSync() 는 전역이라 다른 장면의
// 그리기가 이 장면의 밀린 효과를 돌릴 수 있고, 그때 던지면 오류가 그리던 다른 장면에서 나오기 때문이다
export function useHold(): (pending: Promise<void>) => void {
	const registry = getContext<HoldRegistry | undefined>(HOLD);
	if (registry === undefined) {
		throw new Error('useHold 는 svelteScene 이 띄운 컴포넌트 안에서만 쓸 수 있다');
	}
	return (pending) => {
		if (!registry.open) {
			// 받지 않은 약속이 나중에 거절돼도 처리되지 않은 거절로 새지 않게 한다
			pending.catch(() => {});
			registry.fault ??= new Error('hold 는 mount·update 가 도는 동안에만 부를 수 있다');
			return;
		}
		registry.pending.push(pending);
	};
}

/**
 * 캔버스에 그린 물체를 누를 수 있게 내놓는다. 컴포넌트를 만들 때 한 번 부르고, 그 컴포넌트가 내려가면 함께 거둔다.
 * 한 장면에서 여러 번 부르면 나중에 부른 것부터 묻는다
 */
export function useObjectAt(find: ObjectAt): void {
	const finds = getContext<Set<ObjectAt> | undefined>(OBJECTS);
	if (finds === undefined) throw new Error('useObjectAt 은 svelteScene 이 띄운 컴포넌트 안에서만 쓸 수 있다');
	finds.add(find);
	onDestroy(() => finds.delete(find));
}

// 모인 약속이 없으면 undefined, 있으면 모두 끝났을 때 끝나고 하나라도 거절되면 거절된다
function collect(registry: HoldRegistry): Promise<void> | undefined {
	if (registry.pending.length === 0) return undefined;
	const all = Promise.all(registry.pending).then(() => undefined);
	registry.pending = [];
	return all;
}

// 입력 상태는 안에서만 고치므로 readonly 를 벗긴다
type Writable<T> = { -readonly [K in keyof T]: T[K] };

// unmount 의 약속은 내려가다 던지면 나중에 거절된다. destroy 는 void 계약이고 이미 DOM 은
// 치워졌으니, 거절을 여기서 거두어 처리되지 않은 거절로 새지 않게 한다(호출한 쪽이 할 일이 없다)
function release(app: ReturnType<typeof mountComponent>): void {
	unmount(app).catch(() => {});
}

// 내려가다 던지면 Svelte 가 노드를 못 지우고 멈춘다. 그때 장면이 mount 때 target 에 넣은
// 맨 앞부터 맨 뒤 노드까지(양끝 포함)만 지운다. 그 사이에는 Svelte 가 나중에 블록 안에 넣은
// 노드가 들어 있고, 범위 밖(앞에 있던 것, 뒤에 붙은 오버레이나 다른 장면)은 건드리지 않는다.
// 양끝 가운데 하나라도 target 에 없으면 범위를 믿을 수 없으니 기록한 노드 가운데 남은 것만 지운다
function removeOwned(target: HTMLElement, owned: readonly ChildNode[]): void {
	const first = owned[0];
	const last = owned[owned.length - 1];
	if (first === undefined || last === undefined) return;
	if (first.parentNode === target && last.parentNode === target) {
		let node: ChildNode | null = first;
		while (node !== null) {
			const next: ChildNode | null = node === last ? null : node.nextSibling;
			node.remove();
			node = next;
		}
		return;
	}
	for (const node of owned) if (node.parentNode === target) node.remove();
}

export function svelteScene<P>(component: Component<SceneInput<P>>): Mount<P> {
	return (target, input): MountedScene<P> => {
		const registry: HoldRegistry = { open: false, pending: [], fault: null };
		// 화면을 그리는 값이 아니라 누를 때만 읽는 목록이다
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const finds = new Set<ObjectAt>();
		const state = $state<Writable<SceneInput<P>>>({ ...input });
		// $state 는 객체를 넣을 때마다 새 프록시로 감싸 바뀐 것으로 센다. 같은 객체면 넣지 않아야
		// props·canvas 를 읽는 효과(영상 src, 텍스처 올리기)가 프레임마다 다시 돌지 않는다
		let lastProps = input.props;
		let lastMarks = input.marks;

		// 입력을 넣고 효과까지 흘려 DOM 을 맞추는 동안만 등록을 연다
		const render = (run: () => void): Promise<void> | undefined => {
			registry.open = true;
			try {
				run();
				flushSync();
			} catch (e) {
				// 던진 update 가 등록한 약속을 다음 update 가 이어받지 않게 하고,
				// 버린 약속이 나중에 거절돼도 처리되지 않은 거절로 새지 않게 한다
				for (const abandoned of registry.pending) abandoned.catch(() => {});
				registry.pending = [];
				throw e;
			} finally {
				registry.open = false;
			}
			return collect(registry);
		};

		let app: ReturnType<typeof mountComponent> | undefined;
		// mount 가 도는 동안은 이 장면만 target 을 고치니, 앞뒤 차이가 곧 이 장면이 넣은 노드다
		const before = [...target.childNodes];
		const inserted = () => [...target.childNodes].filter((node) => !before.includes(node));
		let first: Promise<void> | undefined;
		try {
			first = render(() => {
				app = mountComponent(component, {
					target,
					props: state,
					// mount 가 받는 context 는 일반 Map 이고 반응형일 이유가 없다
					// eslint-disable-next-line svelte/prefer-svelte-reactivity
					context: new Map<symbol, unknown>([[HOLD, registry], [OBJECTS, finds]])
				});
			});
		} catch (e) {
			// 돌려줄 손잡이가 없으니 반쯤 그려진 장면을 여기서 치운다. mountComponent 안(컴포넌트의 초기화)에서 던지면
			// app 은 없지만 Svelte 가 그 mount 의 뿌리 효과를 걷어 그때까지 만든 효과도 함께 걷힌다. flushSync 에서 던지면
			// app 이 있으니 내린다
			const partial = inserted();
			try {
				if (app !== undefined) release(app);
				flushSync();
			} catch {
				// 치우다 던져도 처음 오류를 알린다
			}
			for (const node of partial) if (node.parentNode === target) node.remove();
			throw e;
		}
		// 내려가다 던질 때 지울 범위의 양끝을 정한다
		const owned = inserted();

		return {
			ready: first ?? Promise.resolve(),
			objectAt(x, y) {
				for (const find of [...finds].reverse()) {
					const object = find(x, y);
					if (object !== null) return object;
				}
				return null;
			},
			update(next) {
				if (app === undefined) throw new Error('이미 destroy 한 장면이다');
				// 그리기 밖에서 부른 hold 의 잘못을 이 장면의 오류로 알린다. 입력은 넣지 않고, 알린 잘못은 지운다
				const fault = registry.fault;
				if (fault !== null) {
					registry.fault = null;
					throw fault;
				}
				return render(() => {
					state.progress = next.progress;
					state.time = next.time;
					if (next.props !== lastProps) {
						lastProps = next.props;
						state.props = next.props;
					}
					if (next.marks !== lastMarks) {
						lastMarks = next.marks;
						if (next.marks) state.marks = next.marks;
						else delete state.marks;
					}
					state.phase = next.phase;
					state.mode = next.mode;
					state.seed = next.seed;
					if (
						next.canvas.width !== state.canvas.width ||
						next.canvas.height !== state.canvas.height
					) {
						state.canvas = next.canvas;
					}
				});
			},
			destroy() {
				if (app === undefined) return;
				const mounted = app;
				app = undefined;
				release(mounted);
				flushSync();
				// 제대로 내려갔으면 Svelte 가 기록한 노드를 모두 지웠으니 손대지 않는다.
				// 하나라도 target 에 남았으면 정리가 던져 멈춘 것이다
				if (owned.some((node) => node.parentNode === target)) removeOwned(target, owned);
			}
		};
	};
}
