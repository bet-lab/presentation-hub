export const load = (): Promise<Response> => window.fetch('/x');
export const socket = (): WebSocket => new globalThis['WebSocket']('wss://example.test/x');
export const channel = (): BroadcastChannel => new self.BroadcastChannel('hub');
