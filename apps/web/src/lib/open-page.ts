/** Leaves the app for a page elsewhere. In a file of its own so that tests can replace it. */
export const openPage = (url: string) => window.location.assign(url);
