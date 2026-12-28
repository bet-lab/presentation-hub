import { ChildProcess } from 'node:child_process';

// `node --import <이 파일>` 로 띄운 허브 서버가 빌더(build/builder.js)를 띄울 때, 그 자리에 PH_TEST_BUILDER 의 빌더를
// 띄운다(시험이 쥐는 빌더, tests/helpers/builder-barrier.ts). 서버의 코드와 빌더를 고르는 길은 그대로다.
// 자식 프로세스에는 이 훅이 걸리지 않는다. 시험이 빌드를 차례대로 세므로, 허브가 켠 뒤 저장의 답을 미리 만드는 빌드는 끈다.
// 그 빌드를 쥐려는 시험은 HUB_TEST_SKIP_PREPARE 를 빈 값으로 준다.
const swap = process.env.PH_TEST_BUILDER;

if (swap !== undefined && swap !== '') {
	const original: unknown = Reflect.get(ChildProcess.prototype, 'spawn');
	if (typeof original !== 'function') throw new Error('ChildProcess.prototype.spawn 이 없다');
	process.env.HUB_TEST_SKIP_PREPARE ??= '1';
	Reflect.set(ChildProcess.prototype, 'spawn', function (this: ChildProcess, options: unknown) {
		const args: unknown = typeof options === 'object' && options !== null ? Reflect.get(options, 'args') : undefined;
		if (Array.isArray(args) && args.some((a) => typeof a === 'string' && a.endsWith('/build/builder.js'))) {
			const swapped = args.map((a) => (typeof a === 'string' && a.endsWith('/build/builder.js') ? swap : a));
			return Reflect.apply(original, this, [{ ...Object(options), args: swapped }]);
		}
		return Reflect.apply(original, this, [options]);
	});
}
