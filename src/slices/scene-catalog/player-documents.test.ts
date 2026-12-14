import { describe, expect, it } from 'vitest';
import { createPlayerDocuments, type FrameDocument } from './player-documents.svelte.ts';

const doc = (url: string, readyState: DocumentReadyState = 'complete'): FrameDocument => ({
	URL: url,
	readyState,
	location: { pathname: url.replace(/^[a-z]+:\/\/[^/]+/, '') }
});

describe('createPlayerDocuments', () => {
	it('빈 문서(about:blank)와 아직 읽는 문서는 세지 않는다', () => {
		const documents = createPlayerDocuments();
		documents.note(null);
		documents.note(undefined);
		documents.note(doc('about:blank'));
		documents.note(doc('http://hub.test/g/aaaaaaaaaaaaaaaa/player.html', 'interactive'));
		expect(documents.ready('/g/aaaaaaaaaaaaaaaa/player.html')).toBe(false);
	});

	it('띄우려는 문서가 다 읽혔을 때만 보낼 수 있다. 새 문서를 띄우는 동안 앞 문서에는 보내지 않는다', () => {
		const documents = createPlayerDocuments();
		documents.note(doc('http://hub.test/g/aaaaaaaaaaaaaaaa/player.html'));
		expect(documents.ready('/g/aaaaaaaaaaaaaaaa/player.html')).toBe(true);
		expect(documents.ready(null)).toBe(false);
		// src 를 새 세대의 문서로 바꿨지만 iframe 에는 아직 앞 문서가 있다
		expect(documents.ready('/g/bbbbbbbbbbbbbbbb/player.html')).toBe(false);
		documents.note(doc('http://hub.test/g/aaaaaaaaaaaaaaaa/player.html'));
		expect(documents.ready('/g/bbbbbbbbbbbbbbbb/player.html')).toBe(false);
		documents.note(doc('http://hub.test/g/bbbbbbbbbbbbbbbb/player.html'));
		expect(documents.ready('/g/bbbbbbbbbbbbbbbb/player.html')).toBe(true);
		expect(documents.ready('/g/aaaaaaaaaaaaaaaa/player.html')).toBe(false);
	});
});
