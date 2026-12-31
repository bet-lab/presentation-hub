import { MediaType, UnsupportedFormat } from './media-hash.values.ts';

// 매체의 형식을 바이트의 머리에서 읽는 판별 표. 파일 이름이나 확장자는 보지 않는다. 같은 바이트는 언제나 같은 형식이라
// 메타 파일의 type 이 바이트만으로 정해진다. 받는 형식은 그림 png·jpeg·webp·avif·gif·svg 와 영상 mp4·webm·mov 다.

/** 매체로 받는 형식 전부. 허브 화면이 파일을 올리기 전에 가르고 안내할 때도 이 목록을 쓴다 */
export const acceptedTypes: readonly string[] = [
	MediaType.PNG, MediaType.JPEG, MediaType.WEBP, MediaType.AVIF, MediaType.GIF, MediaType.SVG, MediaType.MP4, MediaType.WEBM, MediaType.MOV
].map(({ text }) => text);

/** 형식을 읽는 데 쓰는 머리의 길이. 파일이 이보다 짧으면 있는 만큼만 넘긴다 */
export const FORMAT_HEAD_BYTES = 4096;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const EBML = [0x1a, 0x45, 0xdf, 0xa3];

const startsWith = (head: Uint8Array, signature: readonly number[]): boolean =>
	head.length >= signature.length && signature.every((byte, at) => head[at] === byte);

/** 그 자리의 바이트를 한 바이트 한 글자로 읽는다. 머리 밖은 잘린다 */
const ascii = (head: Uint8Array, start: number, end: number): string => String.fromCharCode(...head.subarray(start, end));

// ISO 미디어 파일(mp4, mov, avif)의 첫 상자 ftyp 이 적는 상표. 으뜸 상표 하나와 함께 읽을 수 있는 상표들이다
const AVIF_BRANDS = new Set(['avif', 'avis']);
const QUICKTIME = 'qt  ';
const MP4_BRANDS = new Set([
	'isom',
	'iso2',
	'iso3',
	'iso4',
	'iso5',
	'iso6',
	'iso7',
	'iso8',
	'iso9',
	'mp41',
	'mp42',
	'avc1',
	'M4V ',
	'M4VH',
	'M4VP',
	'mmp4',
	'dash',
	'msdh',
	'msnv',
	'MSNV',
	'f4v ',
	'XAVC'
]);
// 받지 않는 파일의 으뜸 상표: 소리만 든 파일(M4A 들), HEIF 그림·그림 묶음, 3GPP 파일(3g 로 시작하는 상표). 함께 읽을 수 있는
// 상표에 mp4 의 것이 있어도 영상으로 받지 않는다
const REFUSED_3GPP = /^3g/;
const REFUSED_MAJORS = new Set([
	'M4A ',
	'M4B ',
	'M4P ',
	'heic',
	'heix',
	'heim',
	'heis',
	'hevc',
	'hevx',
	'hevm',
	'hevs',
	'mif1',
	'msf1'
]);

/** ftyp 상자의 상표들. 으뜸 상표가 맨 앞이다. 첫 상자가 ftyp 이 아니면 null 이다 */
const brandsOf = (head: Uint8Array): string[] | null => {
	if (head.length < 12 || ascii(head, 4, 8) !== 'ftyp') return null;
	const declared = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(0);
	// 상자의 길이가 머리(크기 4, 이름 4, 으뜸 상표 4, 판 4)보다 짧게 적혔으면 으뜸 상표만 본다
	const end = declared >= 16 ? Math.min(declared, head.length) : 12;
	const brands = [ascii(head, 8, 12)];
	for (let at = 16; at + 4 <= end; at += 4) brands.push(ascii(head, at, at + 4));
	return brands;
};

/** AVIF 묶음은 sharp 가 첫 장만 읽기도 한다. 파일에 적힌 상표로도 본다 */
export const isAvifSequence = (head: Uint8Array): boolean => brandsOf(head)?.includes('avis') === true;

const isoFormat = (brands: readonly string[]): MediaType | UnsupportedFormat => {
	const [major = ''] = brands;
	// 3GPP 파일은 함께 적은 상표가 무엇이든 받지 않는다. HEIF 의 으뜸 상표(mif1 등)는 avif 상표를 함께 적은 AVIF 일 수 있어 그 뒤에 본다
	if (REFUSED_3GPP.test(major)) return new UnsupportedFormat();
	if (brands.some((brand) => AVIF_BRANDS.has(brand))) return MediaType.AVIF;
	if (major === QUICKTIME) return MediaType.MOV;
	if (REFUSED_MAJORS.has(major)) return new UnsupportedFormat();
	if (brands.some((brand) => MP4_BRANDS.has(brand))) return MediaType.MP4;
	return brands.includes(QUICKTIME) ? MediaType.MOV : new UnsupportedFormat();
};

// EBML 머리 안에서 문서 종류(DocType, 0x4282)를 찾는 범위. 머리의 앞쪽에 있다
const DOCTYPE_SEARCH_BYTES = 64;

/** EBML 문서의 종류(webm, matroska). 찾지 못하면 null 이다. 길이는 한 바이트로 적힌 것만 읽는다 */
const ebmlDocType = (head: Uint8Array): string | null => {
	const limit = Math.min(head.length, DOCTYPE_SEARCH_BYTES) - 2;
	for (let at = EBML.length; at < limit; at++) {
		if (head[at] !== 0x42 || head[at + 1] !== 0x82) continue;
		const mark = head[at + 2] ?? 0;
		return (mark & 0x80) === 0 ? null : ascii(head, at + 3, at + 3 + (mark & 0x7f));
	}
	return null;
};

/**
 * 뿌리 요소 앞에 올 수 있는 것 하나(XML 선언·처리 지시, 주석, DOCTYPE)를 건너뛴 글. 건너뛸 것이 없으면 null 이다.
 * svg 문서일 수 없는 것을 만나면 빈 글이다
 */
const skipProlog = (text: string): string | null => {
	const after = (close: string): string | null => {
		const end = text.indexOf(close);
		return end < 0 ? '' : text.slice(end + close.length);
	};
	if (text.startsWith('<?')) return after('?>');
	if (text.startsWith('<!--')) return after('-->');
	if (!/^<!DOCTYPE/i.test(text)) return null;
	// DOCTYPE 이 적는 뿌리 요소의 이름이 svg 가 아니면 svg 문서가 아니다. HTML 문서(<!DOCTYPE html>) 안의 svg 요소를 받지 않는다
	if (/^<!DOCTYPE\s+([^\s>[]*)/i.exec(text)?.[1] !== 'svg') return '';
	// 안쪽 선언([ … ])이 있는 DOCTYPE 은 ]> 로 끝난다
	const close = text.indexOf('>');
	const inner = text.indexOf('[');
	return inner >= 0 && inner < close ? after(']>') : after('>');
};

/**
 * 머리의 글이 svg 뿌리 요소로 시작하는 XML 인가. 빈칸, 선언, 주석, DOCTYPE 은 건너뛴다. 맨 앞의 바이트 순서 표시는 글로 읽을 때
 * 빠진다(TextDecoder 가 뺀다)
 */
const isSvg = (head: Uint8Array): boolean => {
	let text = new TextDecoder('utf-8').decode(head).trimStart();
	for (let rest = skipProlog(text); rest !== null; rest = skipProlog(text)) text = rest.trimStart();
	return /^<svg[\s>/]/.test(text);
};

/** 매체로 받는 바이트의 형식 글. 받지 않는 형식이면 null 이다 */
export function mediaTypeOf(bytes: Uint8Array): string | null {
	const type = readFormat(bytes.subarray(0, FORMAT_HEAD_BYTES));
	return type instanceof UnsupportedFormat ? null : type.text;
}

/** 파일의 머리(앞 FORMAT_HEAD_BYTES 바이트까지)에서 형식을 읽는다 */
export function readFormat(head: Uint8Array): MediaType | UnsupportedFormat {
	if (startsWith(head, PNG)) return MediaType.PNG;
	if (startsWith(head, JPEG)) return MediaType.JPEG;
	const magic = ascii(head, 0, 6);
	if (magic === 'GIF87a' || magic === 'GIF89a') return MediaType.GIF;
	if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return MediaType.WEBP;
	const brands = brandsOf(head);
	if (brands !== null) return isoFormat(brands);
	if (startsWith(head, EBML)) return ebmlDocType(head) === 'webm' ? MediaType.WEBM : new UnsupportedFormat();
	return isSvg(head) ? MediaType.SVG : new UnsupportedFormat();
}
