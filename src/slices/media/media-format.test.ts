import { describe, expect, it } from 'vitest';
import { acceptedTypes, FORMAT_HEAD_BYTES, readFormat } from './media-format.wire.ts';
import { MediaType, UnsupportedFormat } from './media-hash.values.ts';

// 형식마다 실제 인코더가 쓰는 머리의 꼴을 손으로 짓는다(ffmpeg 가 낸 파일의 앞부분과 같은 꼴이다)

const text = (raw: string): number[] => [...raw].map((char) => char.charCodeAt(0));
const bytes = (...parts: (number[] | string)[]): Uint8Array =>
	Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? text(part) : part)));

/** 길이를 앞에 둔 ftyp 상자. 으뜸 상표, 판(4바이트), 함께 읽을 수 있는 상표들 */
const ftyp = (major: string, ...compatible: string[]): Uint8Array => {
	const size = 16 + compatible.length * 4;
	return bytes([0, 0, 0, size], 'ftyp', major, [0, 0, 2, 0], ...compatible, [0, 0, 0, 8], 'free');
};

/** EBML 머리. 문서 종류(DocType)를 한 바이트 길이로 적는다 */
const ebml = (docType: string): Uint8Array =>
	bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01], [0x42, 0x82, 0x80 | docType.length], docType, [0x42, 0x87, 0x81, 0x02]);

const utf8 = (raw: string): Uint8Array => new TextEncoder().encode(raw);

const typeOf = (head: Uint8Array): string => {
	const read = readFormat(head);
	return read instanceof UnsupportedFormat ? 'unsupported' : read.text;
};

describe('readFormat', () => {
	it('받는 그림 형식을 머리에서 읽는다', () => {
		expect(typeOf(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d], 'IHDR'))).toBe('image/png');
		expect(typeOf(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0x10], 'JFIF'))).toBe('image/jpeg');
		expect(typeOf(bytes([0xff, 0xd8, 0xff, 0xe1, 0, 0x10], 'Exif'))).toBe('image/jpeg');
		expect(typeOf(bytes('GIF89a', [0xa0, 0, 0x5a, 0]))).toBe('image/gif');
		expect(typeOf(bytes('GIF87a', [0xa0, 0, 0x5a, 0]))).toBe('image/gif');
		expect(typeOf(bytes('RIFF', [0x24, 0, 0, 0], 'WEBP', 'VP8 '))).toBe('image/webp');
		expect(typeOf(ftyp('avif', 'avif', 'mif1', 'miaf'))).toBe('image/avif');
		// 움직이는 AVIF(으뜸 상표 avis)와, 으뜸 상표가 mif1 이고 함께 읽을 수 있는 상표에 avif 가 있는 파일
		expect(typeOf(ftyp('avis', 'avis', 'msf1', 'iso8'))).toBe('image/avif');
		expect(typeOf(ftyp('mif1', 'mif1', 'avif', 'miaf'))).toBe('image/avif');
	});

	it('받는 영상 형식을 머리에서 읽는다', () => {
		expect(typeOf(ftyp('isom', 'isom', 'iso2', 'avc1', 'mp41'))).toBe('video/mp4');
		expect(typeOf(ftyp('mp42', 'mp42', 'isom'))).toBe('video/mp4');
		expect(typeOf(ftyp('M4V ', 'M4V ', 'mp42'))).toBe('video/mp4');
		expect(typeOf(ftyp('qt  ', 'qt  '))).toBe('video/quicktime');
		// 길이를 으뜸 상표만 들 만큼 적은 ftyp 상자
		expect(typeOf(bytes([0, 0, 0, 12], 'ftyp', 'qt  '))).toBe('video/quicktime');
		expect(typeOf(ebml('webm'))).toBe('video/webm');
	});

	it('SVG 는 뿌리 요소로 읽는다. 앞의 바이트 순서 표시, 빈칸, 선언, 주석, DOCTYPE 은 건너뛴다', () => {
		expect(typeOf(utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('image/svg+xml');
		expect(typeOf(utf8('<svg/>'))).toBe('image/svg+xml');
		expect(typeOf(utf8('\n  <svg\n\twidth="10"></svg>'))).toBe('image/svg+xml');
		expect(typeOf(bytes([0xef, 0xbb, 0xbf], '<?xml version="1.0"?><svg></svg>'))).toBe('image/svg+xml');
		const prolog =
			'<?xml version="1.0" encoding="UTF-8"?>\n<!-- 만든 도구 -->\n' +
			'<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n' +
			'<?xml-stylesheet href="a.css"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>';
		expect(typeOf(utf8(prolog))).toBe('image/svg+xml');
		expect(typeOf(utf8('<!DOCTYPE svg [ <!ENTITY a "b"> ]>\n<svg></svg>'))).toBe('image/svg+xml');
	});

	it('받지 않는 형식은 UnsupportedFormat 이다', () => {
		const refused: [string, Uint8Array][] = [
			['빈 파일', new Uint8Array()],
			['글', utf8('hello')],
			['HTML', utf8('<!DOCTYPE html><html><body><svg></svg></body></html>')],
			['HTML 안의 svg', utf8('<html><svg></svg></html>')],
			['HTML DOCTYPE 바로 뒤의 svg', utf8('<!DOCTYPE html><svg xmlns="http://www.w3.org/2000/svg"></svg>')],
			['소문자 HTML DOCTYPE 뒤의 svg', utf8('<!doctype html>\n<svg></svg>')],
			['이름이 없는 DOCTYPE 뒤의 svg', utf8('<!DOCTYPE><svg></svg>')],
			['svg 로 시작하는 다른 이름의 DOCTYPE', utf8('<!DOCTYPE svgx><svg></svg>')],
			['svg 로 시작하는 다른 요소', utf8('<svgx></svgx>')],
			['닫히지 않은 주석 뒤의 svg', utf8('<!-- <svg></svg>')],
			['PDF', utf8('%PDF-1.7\n')],
			['BMP', bytes('BM', [0xf6, 0xa8, 0, 0])],
			['TIFF', bytes('II', [0x2a, 0, 0x6a, 0x83, 0, 0])],
			['WAV', bytes('RIFF', [0xce, 0x58, 1, 0], 'WAVE', 'fmt ')],
			['Matroska', ebml('matroska')],
			['EBML 머리만', bytes([0x1a, 0x45, 0xdf, 0xa3])],
			['M4A', ftyp('M4A ', 'M4A ', 'isom', 'iso2')],
			['HEIC', ftyp('heic', 'mif1', 'heic')],
			['HEIF 그림 묶음', ftyp('msf1', 'msf1', 'iso8', 'hevc')],
			['3GP', ftyp('3gp4', '3gp4')],
			['mp4 상표를 함께 적은 3GP', ftyp('3gp4', '3gp4', 'isom', 'mp41')],
			['mp4 상표를 함께 적은 3G2', ftyp('3g2a', '3g2a', 'isom')],
			['avif 상표를 함께 적은 3GP', ftyp('3gp4', '3gp4', 'avif')],
			['avis 상표를 함께 적은 3G2', ftyp('3g2a', 'avis')],
			['상표를 모르는 ftyp', ftyp('zzzz', 'yyyy')],
			['ZIP', bytes('PK', [3, 4, 0x14, 0])],
			['PNG 서명의 앞부분만', bytes([0x89], 'PNG')]
		];
		for (const [name, head] of refused) expect(typeOf(head), name).toBe('unsupported');
	});

	it('머리의 길이(FORMAT_HEAD_BYTES)만 넘겨도 같은 답이다. 그보다 뒤의 바이트는 형식을 바꾸지 않는다', () => {
		const long = new Uint8Array(FORMAT_HEAD_BYTES * 2);
		long.set(ftyp('isom', 'isom', 'mp41'));
		expect(typeOf(long.subarray(0, FORMAT_HEAD_BYTES))).toBe('video/mp4');
		expect(typeOf(long)).toBe('video/mp4');
	});

	it('화면이 받는 형식의 목록은 머리에서 읽는 형식 전부와 같다', () => {
		const heads = [
			bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]), bytes([0xff, 0xd8, 0xff, 0xe0]), bytes('RIFF', [0, 0, 0, 0], 'WEBP'), ftyp('avif', 'avif'),
			bytes('GIF89a'), utf8('<svg/>'), ftyp('mp42', 'mp42'), ebml('webm'), ftyp('qt  ', 'qt  ')
		];
		expect(acceptedTypes).toEqual(heads.map(typeOf));
	});

	it('읽은 형식은 받는 형식의 값 그대로다', () => {
		expect(readFormat(ftyp('qt  ', 'qt  '))).toBe(MediaType.MOV);
		expect(readFormat(ebml('webm'))).toBe(MediaType.WEBM);
	});
});
