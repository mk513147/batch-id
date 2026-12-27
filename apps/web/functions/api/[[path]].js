/** Passes requests for /api to the API, a Worker without a public address of its own. */
export const onRequest = ({ request, env }) => env.API.fetch(request);
