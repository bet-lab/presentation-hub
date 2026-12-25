import type { CodeJson } from './target.values.ts';

/** 화면에서 물체를 부르는 말 */
export const objectName = ({ name, id }: { name: string; id?: string }) => (id ? `${name} ${id}` : name);

/** 고칠 줄을 사람이 읽는 말로 적는다. 장면 폴더의 이름부터 적으면 어느 장면인지 안다 */
export const codeName = ({ file, line, nth, of }: CodeJson) =>
	`${file.replace(/^(?:hub\/src\/)?scenes\//, '')} ${line}번째 줄${nth && of ? ` (${of}개 중 ${nth}번째)` : ''}`;
