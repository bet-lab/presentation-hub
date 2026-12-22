// 계약 시험에서는 참고 화면의 테마 링크를 렌더링하지 않는다.
export function resolve(): never {
	throw new Error('계약 시험에서는 SvelteKit 화면의 주소를 만들 수 없다');
}
