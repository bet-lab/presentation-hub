// vitest 의 contract 프로젝트에서 SvelteKit 의 $app/navigation 대신 읽힌다. 계약 시험은 슬라이스의 공개 면을 읽을 뿐 화면을
// 그리지 않으므로, 이 함수가 불리면 시험이 잘못 짜인 것이다.
export function invalidateAll(): Promise<void> {
	return Promise.reject(new Error('계약 시험은 화면을 그리지 않는다'));
}
