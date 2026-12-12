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

export function svelteScene<P>(component: Component<SceneInput<P>>): Mount<P> {
	return (target, input): MountedScene<P> => {
		const registry: HoldRegistry = { open: false, pending: [] };
		const state = $state<SceneInput<P>>({ ...input });

		// 입력을 넣고 효과까지 흘려 DOM 을 맞추는 동안만 등록을 연다
		const render = (run: () => void): Promise<void> | undefined => {
			registry.open = true;
			try {
				run();
				flushSync();
			} finally {
				registry.open = false;
			}
			return collect(registry);
		};

		let app: ReturnType<typeof mountComponent> | undefined;
		const first = render(() => {
			app = mountComponent(component, {
				target,
				props: state,
				// mount 가 받는 context 는 일반 Map 이고 반응형일 이유가 없다
				// eslint-disable-next-line svelte/prefer-svelte-reactivity
				context: new Map([[HOLD, registry]])
			});
		});

		return {
			ready: first ?? Promise.resolve(),
			update(next) {
				if (app === undefined) throw new Error('이미 destroy 한 장면이다');
				return render(() => {
					state.progress = next.progress;
					state.time = next.time;
					state.props = next.props;
					state.phase = next.phase;
					state.mode = next.mode;
					state.seed = next.seed;
					state.canvas = next.canvas;
				});
			},
			destroy() {
				if (app === undefined) return;
				const mounted = app;
				app = undefined;
				void unmount(mounted);
				flushSync();
			}
		};
	};
}
