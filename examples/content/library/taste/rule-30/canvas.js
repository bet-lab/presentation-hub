const canvas = document.querySelector('main');
for (const piece of document.querySelectorAll('template')) {
	canvas.append(piece.content.cloneNode(true));
}
