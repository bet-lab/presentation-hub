export const settings: { port?: string; host?: string; open?: boolean } = {};
settings.port ??= '4173';
settings.host ||= '127.0.0.1';
settings.open &&= false;
