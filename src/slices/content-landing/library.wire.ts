/** 디코딩한 주소 조각만 받는다. 파일 이름·확장자·폴더는 요청에서 받지 않는다. */
export type LibraryTarget = { name?: string; collection?: string; id?: string };
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const item = /^(?:site|deck|effect|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function libraryResource({ name, collection, id }: LibraryTarget) {
	if (name !== undefined && (name.length > 64 || !slug.test(name))) return null;
	if (collection === undefined && id === undefined) return { path: null, editable: false };
	if (collection === 'reasons' && id === undefined) return { path: 'library/reasons.json', editable: false };
	if (collection !== 'items' && collection !== 'sets' && collection !== 'statements') return null;
	if (!id || !(collection === 'items' ? item : slug).test(id)) return null;
	return { path: 'library/' + collection + '/' + id + '.json', editable: collection !== 'sets' };
}
