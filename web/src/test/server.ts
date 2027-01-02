import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

/**
 * The fake API every test talks to. Each test adds the handlers it needs; the domain list is
 * here because the signed-in frame asks for it on every screen.
 */
export const server = setupServer(http.get('/api/domains', () => HttpResponse.json([])));
