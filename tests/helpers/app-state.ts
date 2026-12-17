// vitest 의 unit·contract 프로젝트에서 SvelteKit 의 $app/state 대신 읽힌다. 두 시험은 SvelteKit 앱 밖에서 돌아 page 와 navigating 이
// 없다. page 를 읽는 단위 시험은 vi.mock('$app/state', …) 으로 제 대역을 건다. 대역 없이 읽으면 시험이 잘못 짜인 것이다.
// 계약 시험은 슬라이스의 공개 면을 읽을 뿐 화면을 그리지 않으므로 어느 값도 읽지 않는다.
export const page = {
	get url(): URL {
		throw new Error('이 시험에는 SvelteKit 의 page 가 없다. vi.mock 으로 대역을 건다');
	},
	get shallow(): never {
		throw new Error('이 시험에는 SvelteKit 의 page 가 없다. vi.mock 으로 대역을 건다');
	}
};

export const navigating = {
	get complete(): never {
		throw new Error('이 시험에는 SvelteKit 의 navigating 이 없다. vi.mock 으로 대역을 건다');
	}
};
