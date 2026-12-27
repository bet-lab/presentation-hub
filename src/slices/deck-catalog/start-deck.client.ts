/** 부탁할 글에서 사람이 제 자료의 위치로 고쳐 적을 자리 */
export const REQUEST_FILE = '~/Documents/발표자료.pptx';

/** 자료를 주고 덱의 초안을 맡기는 글. 라이브에서는 새 실험에, 실험 안에서는 그 실험에 만들게 한다 */
export const agentRequest = (workspace: string | undefined): string => [
	`${REQUEST_FILE} 파일을 보고 ${workspace === undefined ? '새 실험' : `${workspace} 실험`}에 덱을 만들어 줘.`,
	'슬라이드를 그림째 붙이지 말고 허브의 장면으로 다시 그려 줘.',
	'숫자와 인용은 그대로 옮기고, 빼거나 바꾼 내용은 목록으로 알려 줘.',
	'다 되면 확인할 화면 주소를 알려 줘.'
].join('\n');
