export const GET = ({ url }: { url: URL }) => {
	if (url.searchParams.has('x')) return new Response('x');
	return new Response('y');
};
