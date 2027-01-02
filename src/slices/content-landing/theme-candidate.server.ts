import * as v from 'valibot';
import { gitText } from '../../platform/git.server.ts';
import type { Checkout } from './checkout.server.ts';
import { readBodies, readCatalogTree, treeAt } from './committed-files.server.ts';
import { available } from './deleted-decks.server.ts';
import { folderTags } from './folder-removal.server.ts';
import type { LibraryPorts } from './ports.ts';
import { fileTag, refused, responseHeaders } from './write-request.server.ts';

const draft = v.strictObject({
	number: v.pipe(v.string(), v.uuid()), generation: v.pipe(v.string(), v.regex(/^[0-9a-f]{16}$/)),
	id: v.string(), from: v.string(), name: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.check((text) => text.isWellFormed())),
	tag: v.nullable(v.pipe(v.string(), v.regex(/^"[0-9a-f]{64}"$/))),
	height: v.picklist([720, 800]), input: v.record(v.pipe(v.string(), v.startsWith('--')), v.string())
});
const changed = () => refused(412, '원본이 바뀌었습니다. 최신 미리보기를 확인하고 다시 저장해 주세요.');

/** 응답을 잃으면 같은 번호와 본문으로 다시 보낸다. 그 사이 후보를 고치거나 지운 경우에는 재생성하지 않는다. */
async function replay(site: Checkout, head: string, number: string, receipt: string, id: string) {
	const [commit, ...others] = (await gitText(site.root, ['rev-list', '-2', '--grep=^Hub-Theme: ' + number + ' ', head])).split('\n');
	if (!commit) return null;
	const message = await gitText(site.root, ['log', '-1', '--format=%B', commit]);
	if (others.length || !message.trimEnd().endsWith('\n\n' + receipt)) return refused(409, '이미 사용한 저장 번호입니다. 테마 목록을 확인해 주세요.');
	const saved = folderTags(await treeAt(site, commit), 'themes').get(id);
	if (!saved || saved !== folderTags(await treeAt(site, head), 'themes').get(id)) {
		return refused(409, '저장한 후보가 다시 바뀌었습니다. 테마 목록에서 확인해 주세요.');
	}
	return Response.json({ id }, { headers: responseHeaders() });
}

/** 일반 테마 저장과 같은 쓰기 차례에서 원본과 후보의 자리를 고정한다. 새 폴더 밖의 경로는 받지 않는다. */
export async function prepareThemeCandidate(
	site: Checkout, head: string, ports: LibraryPorts, input: { text: string; bytes: Uint8Array }, workspace?: string
) {
	const raw = JSON.parse(input.text);
	const result = v.safeParse(draft, raw);
	if (!result.success || Object.keys(raw.input).length !== Object.keys(result.output.input).length || !ports.candidate) {
		return refused(422, '후보 이름과 초안의 값을 확인해 주세요.');
	}
	const { id, name, from, tag, number } = result.output;
	if (!ports.themes.path(id) || !ports.themes.path(from) || id.length > 255) {
		return refused(422, '테마 ID는 영문 소문자와 숫자로 쓰고 단어는 하이픈으로 이어 주세요.');
	}
	const receipt = 'Hub-Theme: ' + number + ' ' + fileTag(input.bytes);
	const prior = await replay(site, head, number, receipt, id);
	if (prior) return prior;
	const { tree, library, themes } = await readCatalogTree(site, head);
	const tags = folderTags(tree, 'themes');
	if (id === 'default' || tags.has(id) || !available(site.root, id, 'themes')) {
		return refused(409, '이미 쓰는 테마 ID입니다. 다른 ID를 입력해 주세요.');
	}
	if ((from === 'default' ? null : tags.get(from)) !== tag) return changed();
	const catalog = [...library, ...themes];
	const view = ports.themes.read(catalog);
	if (view.issues.length) return refused(422, '테마 목록의 오류를 먼저 해결해 주세요.');
	if (view.themes.some(({ meta }) => meta.name.trim().normalize() === name.normalize())) {
		return refused(409, '이미 쓰는 테마 이름입니다. 다른 이름을 입력해 주세요.');
	}
	const prefix = 'themes/' + from + '/';
	const chosen = [...tree].flatMap(([path, entry]) => path.startsWith(prefix) && path !== prefix + 'theme.json'
		? [{ entry, file: { path: path.slice(prefix.length), mode: entry.mode, bytes: new Uint8Array() } }] : []);
	await readBodies(site, chosen);
	const made = await ports.candidate(chosen.map(({ file }) => file), result.output, catalog, workspace);
	if (!made) return changed();
	if ('message' in made) return refused(422, made.message);
	const changes = made.files.map(({ path, bytes }) => ({ path: 'themes/' + id + '/' + path, bytes }));
	return { id, changes, message: '테마 후보 만들기 ' + id + '\n\n' + receipt };
}
