// 장면 파일의 원본 맵 주석(sourceMappingURL)을 지운다. 찾는 식은 Vite 가 묶어 쓰는 convert-source-map 2.0 의 두 식
// (commentRegex·mapFileCommentRegex)과 같다. 그래서 지운 뒤에는 Vite 가 맵을 찾지 못한다.
// 줄바꿈은 남기고 그 밖의 글자만 빈칸으로 바꾼다. 줄과 칸의 자리가 그대로라 오류의 자리도 원본과 맞는다.
const INLINE_MAP_RE =
	/^\s*?\/[/*][@#]\s+?sourceMappingURL=data:(((?:application|text)\/json)(?:;charset=([^;,]+?)?)?)?(?:;(base64))?,(.*?)$/gm;
const MAP_FILE_RE =
	/(?:\/\/[@#][ \t]+?sourceMappingURL=([^\s'"`]+?)[ \t]*?$)|(?:\/\*[@#][ \t]+sourceMappingURL=([^*]+?)[ \t]*?(?:\*\/){1}[ \t]*?$)/gm;

const blank = (match: string) => match.replace(/[^\n]/g, ' ');

export function stripSourceMapComments(code: string): string {
	return code.replace(INLINE_MAP_RE, blank).replace(MAP_FILE_RE, blank);
}
