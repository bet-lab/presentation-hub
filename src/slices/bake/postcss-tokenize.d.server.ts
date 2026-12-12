// postcss 는 토큰 분해기(postcss/lib/tokenize)를 내주지만 그 타입은 싣지 않는다.
// 이 파일은 그 모양만 적는 선언 파일이다(이름에 `.d.` 가 있어 TypeScript 가 선언 파일로 읽는다).
// 모양은 postcss 8.5 의 lib/tokenize.js 를 따른다. 위치(start, end)는 Input.css 안의 글자 번호이고 end 는 그 글자를 포함한다.
declare module 'postcss/lib/tokenize' {
	import type { Input } from 'postcss';

	/** [종류, 글, 시작, 끝]. 공백 토큰에는 위치가 없다. */
	export type CssToken = [type: string, text: string, start?: number, end?: number];

	/** 닫히지 않은 문자열·주석·url( 을 만나면 input.error 로 만든 CssSyntaxError 를 던진다. */
	export default function tokenize(input: Input): { nextToken(): CssToken | undefined; endOfFile(): boolean };
}
