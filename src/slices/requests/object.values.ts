import type { CodeJson } from './target.values.ts';

/** 화면에서 물체를 부르는 말 */
export const objectName = ({ name, id }: { name: string; id?: string }) => (id ? `${name} ${id}` : name);

/** 요청 글과 그림에 함께 쓰는 번호 글자(①부터 ⑳까지) */
export const markName = (n: number) => String.fromCodePoint(0x245f + n);

/** 번호가 가리키는 것. 물체를 누르지 않았으면 영역이다 */
export const markedName = ({ n, object }: { n: number; object?: { name: string; id?: string } }) =>
	`${markName(n)} ${object ? objectName(object) : '영역'}`;

/** 고칠 줄을 사람이 읽는 말로 적는다. 장면 폴더의 이름부터 적으면 어느 장면인지 안다 */
export const codeName = ({ file, line, nth, of }: CodeJson) =>
	`${file.replace(/^(?:hub\/src\/)?scenes\//, '')} ${line}번째 줄${nth && of ? ` (${of}개 중 ${nth}번째)` : ''}`;
