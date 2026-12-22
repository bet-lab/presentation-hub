/** Anonymous HTTP(S) transport for reference inputs and browser resources. */
import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { within } from '../../platform/capture-browser.server.ts';

/** The loopback exception is for one explicitly supplied synthetic test origin. */
export type WebCollectionOptions = { localOrigin?: string };

const privateAddresses = new BlockList();
for (const [address, prefix] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
	['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
	['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
	['203.0.113.0', 24], ['224.0.0.0', 3]
] satisfies [string, number][]) privateAddresses.addSubnet(address, prefix, 'ipv4');

for (const [address, prefix] of [
	['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
] satisfies [string, number][]) privateAddresses.addSubnet(address, prefix, 'ipv6');

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');

/** Parses an explicit HTTP(S) address without user information. */
export function webUrl(input: string): URL {
	const url = URL.parse(input);
	if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
		throw new Error('사용자 정보가 없는 공개 HTTP(S) 주소를 넣는다.');
	}
	return url;
}

/** Checks the address that the socket will use. The test grant requires both exact origin and loopback IP. */
async function destination(url: URL, options: WebCollectionOptions) {
	const hostname = url.hostname.replace(/^\[|\]$/g, '');
	const literal = isIP(hostname);
	const addresses = literal
		? [{ address: hostname, family: literal }]
		: await within(lookup(hostname, { all: true }), 10_000, '주소를 조회하는 시간이 넘었다.');
	const local = url.origin === options.localOrigin;
	const approved = addresses.filter(({ address, family }) => {
		const type = family === 4 ? 'ipv4' : 'ipv6';
		if (local) return loopback.check(address, type);
		return !privateAddresses.check(address, type) && (family === 4 || globalIpv6.check(address, type));
	});
	const first = approved[0];
	if (!first || approved.length !== addresses.length) throw new Error('공개 네트워크 주소만 수집할 수 있다.');
	return first;
}

/** Fetches one hop by the approved IP while retaining the origin for Host and HTTPS verification. */
export async function requestWeb(
	url: URL, options: WebCollectionOptions, method: string, headers: Record<string, string>, cancelled?: AbortSignal
): Promise<IncomingMessage> {
	webUrl(url.href);
	if (method !== 'GET' && method !== 'HEAD') throw new Error('공개 읽기 요청만 허용한다.');
	const { address, family } = await destination(url, options);
	const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
	const timeout = AbortSignal.timeout(45_000);
	const signal = cancelled ? AbortSignal.any([cancelled, timeout]) : timeout;
	return new Promise((resolve, reject) => {
		const outgoing = request(url, {
			method, agent: false, family, signal,
			headers: { ...headers, 'accept-encoding': 'identity' },
			lookup: (_host, _settings, done) => done(null, address, family)
		}, resolve);
		outgoing.on('error', reject);
		outgoing.end();
	});
}

/** Remaining encoded and decoded response bytes across all requests in one capture. */
export type WebBodyBudget = { transferred: number; decoded: number };

/** A failed response body invalidates the capture even if the browser could render without it. */
export class WebBodyError extends Error {}

/** Selects a single HTTP content decoder and rejects codings whose bytes cannot safely replace the response. */
function bodyDecoder(response: IncomingMessage): Transform | undefined {
	const header = response.headers['content-encoding'];
	const encoding = typeof header === 'string' ? header.trim().toLowerCase() : header;
	if (encoding === undefined || encoding === 'identity') return undefined;
	if (response.statusCode === 206) throw new WebBodyError('압축된 부분 응답은 수집할 수 없다.');
	if (encoding === 'gzip') return createGunzip();
	if (encoding === 'br') return createBrotliDecompress();
	if (encoding === 'deflate') return createInflate();
	throw new WebBodyError('지원하지 않는 HTTP 본문 인코딩이다.');
}

/** Streams and validates a body, charging separate per-response and shared limits before and after decoding. */
export async function readWebBody(response: IncomingMessage, resourceLimit: number, budget: WebBodyBudget): Promise<Buffer> {
	if (response.statusCode === 204 || response.statusCode === 205) return Buffer.alloc(0);
	const decoder = bodyDecoder(response);
	const parts: Buffer[] = [];
	let wireBytes = 0;
	let decodedBytes = 0;
	const countWire = new Transform({
		transform(chunk: Buffer, _encoding, done) {
			wireBytes += chunk.byteLength;
			budget.transferred -= chunk.byteLength;
			if (wireBytes > resourceLimit || budget.transferred < 0) {
				done(new WebBodyError('웹 응답 전송 크기 한도를 넘었다.'));
			} else done(null, chunk);
		}
	});
	const collect = async (chunks: AsyncIterable<unknown>) => {
		for await (const chunk of chunks) {
			if (!Buffer.isBuffer(chunk)) throw new WebBodyError('HTTP 응답 본문을 읽지 못했다.');
			decodedBytes += chunk.byteLength;
			budget.decoded -= chunk.byteLength;
			if (decodedBytes > resourceLimit || budget.decoded < 0) throw new WebBodyError('웹 응답 해제 크기 한도를 넘었다.');
			parts.push(chunk);
		}
	};
	try {
		if (decoder) await pipeline(response, countWire, decoder, collect);
		else await pipeline(response, countWire, collect);
	} catch (cause) {
		if (cause instanceof WebBodyError) throw cause;
		throw new WebBodyError(decoder ? 'HTTP 응답의 압축을 풀지 못했다.' : 'HTTP 응답 본문을 끝까지 읽지 못했다.', { cause });
	}
	return Buffer.concat(parts, decodedBytes);
}

/** Follows redirects with the same authorization on each hop and transfers the final response to the caller. */
export async function openWeb(
	url: URL, options: WebCollectionOptions, method = 'GET',
	headers: Record<string, string> = {}, cancelled?: AbortSignal
): Promise<{ url: URL; response: IncomingMessage }> {
	for (let hop = 0; hop < 10; hop += 1) {
		const response = await requestWeb(url, options, method, headers, cancelled);
		const status = response.statusCode ?? 0;
		if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
			response.destroy();
			url = webUrl(new URL(response.headers.location, url).href);
			continue;
		}
		if (status >= 200 && status < 300) return { url, response };
		response.destroy();
		throw new Error(`공개 주소의 응답을 받지 못했다 (HTTP ${status}).`);
	}
	throw new Error('주소의 이동 횟수 한도를 넘었다.');
}
