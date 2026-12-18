/**
 * The journey server's identity settings, shared by the Playwright config (which
 * hands them to the server) and the fixtures (which sign sessions with them).
 * Test-only values: no real Google client, no real secret.
 */
export const JOURNEYS_PORT = 3003;
export const JOURNEYS_ORIGIN = `http://localhost:${JOURNEYS_PORT}`;
export const JOURNEYS_SESSION_SECRET = 'journeys-only-session-secret-0123456789abcdef';
export const JOURNEYS_ADMIN_EMAIL = 'admin@journeys.test';
