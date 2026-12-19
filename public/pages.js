// How many floors are in view at once, and which ones: plain sums, used by controls.js and tested in test-layout.mjs.
export const PER_PAGE = [0, 1, 2, 3, 4, 6];                          // 0: every floor
// list: every project in order; per: floors in view (0 = all); at: the project whose page is open; last: the page
// that was open, for when that project is gone. Returns { page, pages, shown }
export function pageOf(list, per, at, last = 0) {
  if (!per || list.length <= per) return { page: 0, pages: 1, shown: list };
  const pages = Math.ceil(list.length / per), i = list.indexOf(at), page = Math.max(0, Math.min(pages - 1, i >= 0 ? Math.floor(i / per) : last));
  return { page, pages, shown: list.slice(page * per, page * per + per) };
}
// The project to go to for the next (1) or previous (-1) page, round at the ends
export function turnTo(list, per, at, dir) {
  const { page, pages } = pageOf(list, per, at); return list[((page + dir + pages) % pages) * per];
}
