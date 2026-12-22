/** 실제 글꼴과 같은 폴더의 이 이름들만 두 굽기 형식과 원본 변경 검사에 쓴다. */
export const isFontNotice = (name: string): boolean =>
	/^(?:licen[cs]e|ofl|notice|copyright)(?:[._-].*)?$/i.test(name);
