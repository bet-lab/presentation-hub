// 씨앗 난수(32비트 mulberry32). 같은 seed 는 어느 기기에서든 같은 수열을 낸다.
// 장면은 Math.random 을 쓰지 못하므로 무작위 배치를 input.seed 와 이 함수로 만든다.
const MAX_SEED = 2 ** 32 - 1;

/** seed 는 0 이상 2³²−1 이하의 정수다. 돌려준 함수는 부를 때마다 [0, 1) 의 다음 수를 낸다. */
export function seededRandom(seed: number): () => number {
	if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
		throw new Error(`seed 는 0 이상 ${MAX_SEED} 이하의 정수다: ${String(seed)}`);
	}
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
