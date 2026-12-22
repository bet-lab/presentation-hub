import { MediaType } from './media-hash.values.ts';
import type { LibraryMediaUse } from './ports.ts';

/** 원본의 형식은 메타와 바이트를 검사하는 쪽이 결정한다. 파생본이나 파일 이름으로 추정하지 않는다. */
function accepts(role: LibraryMediaUse['role'], type: string) {
	switch (role) {
		case 'image': return type.startsWith('image/');
		case 'video': return type.startsWith('video/');
		case 'svg': return type === MediaType.SVG.text;
		case 'pdf': return type === MediaType.PDF.text;
		case 'extraction': return type === MediaType.EXTRACTION.text;
	}
}

export function mediaUseIssue({ file, path, sha256, role }: LibraryMediaUse, type: string | undefined) {
	if (type && accepts(role, type)) return null;
	return { file, path, rule: 'media-format', message: `매체의 용도(${role})와 원본 형식(${type ?? '없음'})이 다르다. media:${sha256}` };
}

/** 수집·복원·공유에서는 사용할 원본이 확인한 목록에 없을 때도 진행하지 않는다. */
export function verifyMediaUses(uses: readonly LibraryMediaUse[], objects: readonly { sha256: string; type: string }[]) {
	const types = new Map(objects.map(({ sha256, type }) => [sha256, type]));
	const errors: string[] = [];
	for (const use of uses) {
		const issue = mediaUseIssue(use, types.get(use.sha256));
		if (issue) errors.push(`${issue.file}#${issue.path} ${issue.message}`);
	}
	if (errors.length) throw new Error(errors.join('\n'));
}
