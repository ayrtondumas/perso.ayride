// A file under public/, wherever the site is served from.
export const asset=path=>import.meta.env.BASE_URL+path;
// Small site files a deploy changes (course lists, metas): the browser asks the server again instead of reusing
// what Pages let it cache for 10 minutes.
export const FRESH={cache:"no-cache"};
