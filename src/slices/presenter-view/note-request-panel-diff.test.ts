import { expect, it } from 'vitest';
import type { NoteRequest } from './note-agent.client.ts';
import { compare } from './note-request-panel-diff.client.ts';

const answer: NoteRequest = {
	id: 'answer', revision: 3, state: 'reply', segment: 1, beat: 0, field: 'notes', start: 0, end: 0,
	scope: 'both', prompt: '글 다듬기', title: '첫 장', source: 'Read **old note**.',
	props: { title: 'Read **one older source** with **<img src=x>**. **Open' },
	proposal: { note: 'Read **new note**.', props: { title: 'Read **one newer source** with **<img src=x>**. **Open' }, reason: '글 다듬기' },
	tag: 'etag-1', stale: false
};

it('답변의 화면 글은 바뀐 어절 앞뒤에 걸친 강조도 그리며 노트는 원문을 표시한다', () => {
	const host = document.createElement('div');
	compare(document, host, answer);
	const [note, screen] = host.querySelectorAll('.nr-change');
	expect(note.querySelector('.nr-original')?.textContent).toBe('Read **old note**.');
	expect(note.querySelector('.nr-revised')?.textContent).toBe('Read **new note**.');
	expect(note.querySelector('.nr-revised ins')?.textContent).toBe('**new');
	expect(note.querySelector('p strong')).toBeNull();
	expect(screen.querySelector('.nr-original')?.textContent).toBe('Read one older source with <img src=x>. **Open');
	expect(screen.querySelector('.nr-revised')?.textContent).toBe('Read one newer source with <img src=x>. **Open');
	expect(screen.querySelector('.nr-original strong')?.textContent).toBe('one older source');
	expect([...screen.querySelectorAll('.nr-revised strong')].map(node => node.textContent)).toEqual([
		'one ', 'newer', ' source', '<img src=x>'
	]);
	expect(screen.querySelectorAll('.nr-revised ins')).toHaveLength(1);
	expect(screen.querySelector('.nr-revised ins > strong')?.textContent).toBe('newer');
	expect(screen.querySelector('img')).toBeNull();
});

it('강조만 바꾼 화면 글도 변경 표시로 보여 준다', () => {
	const host = document.createElement('div');
	compare(document, host, {
		...answer,
		props: { title: 'Read the whole title' },
		proposal: { props: { title: 'Read **the whole** title' }, reason: '강조 추가' }
	});
	expect(host.querySelector('.nr-revised')?.textContent).toBe('Read the whole title');
	expect(host.querySelector('.nr-revised ins > strong')?.textContent).toBe('the whole');
});
