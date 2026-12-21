/** 파일 이름과 그 파일을 짚는 id가 같은 문법을 쓴다. */
export const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 검사한 파일에 붙일 진단. path는 파일 안의 JSON 포인터다. */
export type TasteIssueJson = { file: string; path: string; rule: string; message: string };

/** 원문에 들어 있는 내용은 오류 메시지에 복사하지 않는다. */
export function fieldMessage(issue: { expected: string | null; input: unknown }): string {
	if (issue.expected === 'never') return '허용하지 않는 칸이다';
	if (issue.input === undefined) return '필수 칸이 빠졌다';
	if (issue.expected === 'string') return '글을 적는다';
	if (issue.expected === 'Array') return '목록을 적는다';
	return '이 칸의 형식을 확인한다';
}

export function shapeIssues(
	file: string,
	issues: readonly { path?: readonly { key: unknown }[]; message: string }[]
): TasteIssueJson[] {
	return issues.map((issue) => ({
		file,
		path: (issue.path ?? []).map(({ key }) =>
			`/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`
		).join(''),
		rule: 'taste-shape',
		message: issue.message
	}));
}
