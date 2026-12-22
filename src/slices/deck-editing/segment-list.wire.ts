// /stops가 돌려준 촬영 입력을 모든 정지 자리 그림의 조건으로 쓴다.
import * as v from 'valibot';

const positions = v.object({
	generation: v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/)),
	input: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
	stops: v.pipe(v.number(), v.safeInteger(), v.minValue(0))
});

export function readPositions(value: unknown, generation: string, count: number) {
	const parsed = v.safeParse(positions, value);
	if (!parsed.success || parsed.output.generation !== generation || parsed.output.stops !== count) return null;
	return parsed.output.input;
}
