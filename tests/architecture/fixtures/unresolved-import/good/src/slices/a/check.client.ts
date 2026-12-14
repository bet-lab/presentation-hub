// 지역에서 묶은 require 는 CommonJS 가 아니다
function require(condition: boolean): void {
	if (!condition) throw new Error('준비되지 않았다');
}

export const check = (ready: boolean) => require(ready);
export const apply = (require: (name: string) => string) => require('../b/index.ts');
