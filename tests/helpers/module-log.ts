import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// `node --import <이 파일>` 로 띄운 프로세스가 푸는 모듈의 주소를 PH_MODULE_LOG 파일에 한 줄씩 적는다.
// 정적 import, import(), require() 를 모두 적는다. 자식 프로세스에는 이 훅이 걸리지 않는다.
const log = process.env.PH_MODULE_LOG;

if (log !== undefined && log !== '') {
	registerHooks({
		resolve(specifier, context, nextResolve) {
			const result = nextResolve(specifier, context);
			appendFileSync(log, `${result.url}\n`);
			return result;
		}
	});
}
