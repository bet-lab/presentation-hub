/**
 * 허브가 켜진 뒤 첫 저장은 빌더의 답이 없어 30초쯤 걸린다. 쓰기 전에 warm으로 답을 미리 마련한다.
 * 마련하는 사이에 온 검사는 같은 것을 또 짓지 않고 기다린다. 마련하지 못했으면 검사가 스스로 짓는다.
 */
export function warmedCheck<A extends unknown[]>(o: { prepare(): Promise<void>; check(...args: A): Promise<boolean> }) {
	let ready: Promise<void> | null = null;
	/** 켜진 동안 한 번만 한다. */
	function warm() {
		ready ??= o.prepare().catch(() => undefined);
	}
	return {
		warm,
		/** 허브가 켜지며 하는 첫 빌드가 끝난 뒤에 이어서 마련한다. 첫 빌드가 없는 허브에서는 하지 않는다. */
		warmAfter(on: boolean, first: () => Promise<unknown>) {
			if (on) void first().then(warm, () => undefined);
		},
		async validate(...args: A) {
			await ready;
			return o.check(...args);
		}
	};
}
