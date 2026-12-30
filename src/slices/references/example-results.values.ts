/** 예제 애셋이 실제로 쓰인 모습이다. 그림은 static/example-results/ 에 있고 scripts/examples/make-results.ts 가 예제 덱과 테마를 찍어 만든다. */

/** line은 목록에 적는 쓰임 한 줄, alt는 결과 그림의 대체 글이다. */
export const exampleResults: Readonly<Record<string, { src: string; line: string; alt: string }>> = {
	'asset-rule-90': {
		src: '/example-results/asset-rule-90.webp', line: '한 장을 채운 큰 그림',
		alt: '규칙 90의 무늬가 화면을 채우고 아래에 설명 한 줄이 붙은 슬라이드'
	},
	'asset-life-board': {
		src: '/example-results/asset-life-board.webp', line: '설명 옆에서 재생하는 영상',
		alt: '생명 게임의 규칙을 설명하는 슬라이드의 영상 칸에서 이 영상이 재생되는 모습'
	},
	'asset-two-rules-colors': {
		src: '/example-results/asset-two-rules-colors.webp', line: '차트 두 계열의 색',
		alt: '미색 바탕에 청록 선과 황토 선으로 두 값을 견준 차트'
	},
	'asset-pretendard': {
		src: '/example-results/asset-pretendard.webp', line: '제목과 본문의 서체',
		alt: '굵은 제목 아래 본문 세 줄과 그림이 놓인 슬라이드'
	}
};
