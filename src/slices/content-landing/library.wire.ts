/** 디코딩한 주소 조각만 받는다. 캔버스는 이름과 정해진 파일 둘만 받고 JSON 경로와 구분한다. */
export type LibraryTarget = { name?: string; collection?: string; id?: string; slug?: string; file?: string };
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const item = /^(?:site|deck|effect|asset|taste)-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const validWorkspace = (name?: string) => name === undefined || (name.length <= 64 && slug.test(name));

export function libraryResource({ name, collection, id, slug: canvas, file }: LibraryTarget) {
	if (!validWorkspace(name)) return null;
	if (canvas !== undefined || file !== undefined) {
		if (collection !== undefined || id !== undefined || !canvas || !slug.test(canvas) ||
			(file !== 'index.html' && file !== 'canvas.js')) return null;
		return { path: null, editable: false, canvas: { slug: canvas, file } };
	}
	if (collection === undefined && id === undefined) return { path: null, editable: false };
	if (collection === 'reasons' && id === undefined) return { path: 'library/reasons.json', editable: false };
	if (collection !== 'items' && collection !== 'sets' && collection !== 'statements') return null;
	if (!id || !(collection === 'items' ? item : slug).test(id)) return null;
	return { path: 'library/' + collection + '/' + id + '.json', editable: collection !== 'sets' };
}
