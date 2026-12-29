/** 실험을 처음 만들며 넣은 설정만 따로 보인다. 쓰기 차례를 내준 뒤 고정한 커밋의 객체만 읽는다. */
import { HUB_EMAIL, HUB_NAME } from '../../platform/editor.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { changesOf, deckTexts } from './experiment-compare.server.ts';
import { setupChanges, SETUP_TITLE } from './experiment-setup.server.ts';

const paths = ['.gitignore', 'tsconfig.json'];

export async function automaticSettings(root: string, live: string, head: string, outside: readonly string[]) {
	if (!paths.some((path) => outside.includes(path))) return [];
	// 따라잡은 뒤에는 공통 조상이 달라진다. 실험의 첫 부모를 따라가 라이브에서 갈라지며 허브가 만든 커밋만 찾는다.
	const [commit, parent, name, email, message] = (await gitText(root, [
		'log', '-1', '--first-parent', '--fixed-strings', '--grep=' + SETUP_TITLE,
		'--format=format:%H%x00%P%x00%cn%x00%ce%x00%B', live + '..' + head
	])).split('\0');
	if (!parent || parent.includes(' ') || name !== HUB_NAME || email !== HUB_EMAIL || message !== SETUP_TITLE) return [];
	await gitText(root, ['merge-base', '--is-ancestor', parent, live]);

	// 커밋 제목만 같거나, 다른 파일도 함께 바꿨거나, 생성 규칙과 원문·실행 권한이 다르면 자동 설정으로 보지 않는다.
	const made = await changesOf(root, parent, commit);
	if (!made.size || [...made.keys()].some((path) => !paths.includes(path))) return [];
	const text = await deckTexts(root, [...made.values()].flatMap(({ before, after }) => [before, after]));
	const expected = await setupChanges(async (path) => {
		const before = made.get(path)?.before;
		if (!before) return undefined;
		const original = text(before);
		if (original === null) throw new Error('설정 원문을 읽지 못했습니다.');
		return original.replace(/^\uFEFF/, '');
	});
	for (const [path, { before, after }] of made) {
		if (!after || after.mode !== (before?.mode ?? '100644') || text(after) !== expected.find((item) => item.path === path)?.bytes.toString()) return [];
	}

	// 중간에 편집했다가 되돌렸으면 현재 남은 차이만 센다. 한쪽이라도 원문이나 실행 권한이 달라졌으면 검토에 남긴다.
	const changed = async (from: string, to: string) => from === to ? [] :
		(await gitBytes(root, ['diff-tree', '-r', '--name-only', '--no-renames', '-z', from, to, '--', ...paths])).toString().split('\0');
	const [ours, theirs] = await Promise.all([changed(commit, head), changed(parent, live)]);
	return outside.filter((path) => made.has(path) && !ours.includes(path) && !theirs.includes(path));
}
