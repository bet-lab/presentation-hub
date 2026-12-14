const get = fetch;

export const load = (): Promise<Response> => get('/x');
