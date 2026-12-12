import { flushSync, getContext, mount as mountComponent, unmount, type Component } from 'svelte';
import type { Mount, MountedScene, SceneInput } from './contract.ts';

const HOLD = Symbol('presentation-hub.hold');

// 장면 인스턴스마다 하나. mount·update 가 도는 동안에만 열린다
type HoldRegistry = { open: boolean; pending: Promise<void>[] };

// 컴포넌트를 만들 때 불러 그 인스턴스의 등록 함수를 얻는다.
// 돌려받은 함수는 그 인스턴스의 mount·update 가 도는 동안(그 안에서 도는 효과 포함)에만 부른다.
export function useHold(): (pending: Promise<void>) => void {
	const registry = getContext<HoldRegistry | undefined>(HOLD);
	if (registry === undefined) {
		throw new Error('useHold 는 svelteScene 이 띄운 컴포넌트 안에서만 쓸 수 있다');
	}
	return (pending) => {
		if (!registry.open) {
			throw new Error('hold 는 mount·update 가 도는 동안에만 부를 수 있다');
		}
		registry.pending.push(pending);
	};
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

export function svelteScene<P>(component: Component<SceneInput<P>>): Mount<P> {
	return (target, input): MountedScene<P> => {
		const registry: HoldRegistry = { open: false, pending: [] };
		const state = $state<Writable<SceneInput<P>>>({ ...input });
		// $state 는 객체를 넣을 때마다 새 프록시로 감싸 바뀐 것으로 센다. 같은 객체면 넣지 않아야
		// props·canvas 를 읽는 효과(영상 src, 텍스처 올리기)가 프레임마다 다시 돌지 않는다
		let lastProps = input.props;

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
		const before = [...target.childNodes];
		// 내려가다 던지면 Svelte 가 노드를 못 지우고 멈추므로, 장면이 더한 노드를 직접 치운다
		const sweep = () => {
			for (const node of [...target.childNodes]) if (!before.includes(node)) node.remove();
		};
		let first: Promise<void> | undefined;
		try {
			first = render(() => {
				app = mountComponent(component, {
					target,
					props: state,
					// mount 가 받는 context 는 일반 Map 이고 반응형일 이유가 없다
					// eslint-disable-next-line svelte/prefer-svelte-reactivity
					context: new Map([[HOLD, registry]])
				});
			});
		} catch (e) {
			// 돌려줄 손잡이가 없으니 반쯤 그려진 장면을 여기서 치운다
			try {
				if (app !== undefined) release(app);
				flushSync();
			} catch {
				// 치우다 던져도 처음 오류를 알린다
			}
			sweep();
			throw e;
		}

		return {
			ready: first ?? Promise.resolve(),
			update(next) {
				if (app === undefined) throw new Error('이미 destroy 한 장면이다');
				return render(() => {
					state.progress = next.progress;
					state.time = next.time;
					if (next.props !== lastProps) {
						lastProps = next.props;
						state.props = next.props;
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
				sweep();
			}
		};
	};
}
