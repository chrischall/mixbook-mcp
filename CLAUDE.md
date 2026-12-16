# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

An MCP server for Mixbook. It makes photo books, calendars, cards, labels and wall prints, shows their pages, and fills the cart on the user's own account. **It never checks out.** `src/api.ts` is the whole list of requests it can send, and `tests/api.test.ts` fails when that list changes. Before adding one, check that it does not order, pay, or close anything. Many Mixbook `GET` requests are changes, so the method tells you nothing.

`docs/MIXBOOK-API.md` has the two APIs and everything seen live.

## Commands

- `npm run build`: `tsc`, then the bundle.
- `npm run test:coverage`: typecheck (source and tests) plus vitest at 100% coverage. CI runs this one.
- `npx mcp-utils-skill-sections --write`: regenerate the `<!-- fleet:… -->` parts of `skills/mixbook/SKILL.md`. Build first.

## Rules that are easy to break

- **The sign-in is the `remember_me` + `session_version` cookie pair, and it is as good as a password.** Keep only those two, never log them, and never put a real one in a test. The order is `MIXBOOK_SESSION`, the saved pair, then the browser, once. A refused `MIXBOOK_SESSION` is reported, never replaced.
- **A save sends every page.** A page left out of `PUT projects/:id` is deleted. An unchanged page is `{id, client_id}`, and `src/book.ts` fills those in.
- **Text prints from `text_document.flow`, the position of each word, not from the text.** So `src/text.ts` breaks the lines itself, with Mixbook's font files. A change there must still match the layouts Mixbook's editor saves.
- **Mixbook's fonts are licensed.** They are read when needed and kept in memory only. Never save or commit one.
- **`mixbook_autofill` refuses a book that has photos on its pages.** Live, it removed placed photos and reset the title.
- **Use REST autofill, not GraphQL `autofillProject`,** which cut a 20-page book to 3 pages. The cart takes a book that is too short to print, or cards in a quantity that is not sold, so `mixbook_add_to_cart` checks both.
- **`src/render.ts` copies the rules of Mixbook's editor.** Mixbook cannot draw a page for anyone else. Anything not drawn must be named in `missing`, never skipped in silence. After a change, compare a page with Mixbook's picture of it (see the docs).
- **A picture across two pages is two linked items** (`related_item_id`). `placePhoto` changes both; `photoSlots` counts them once.
- **A new calendar is unfinished:** some months have no grid of days, and the year is wrong after New Year, until Mixbook's editor opens it. `saveEdit` finishes it with any save, so always save through `saveEdit`.
- **A layout is never applied the way the editor does it:** the editor drops stickers and words it thinks are untouched. `applyLayout` keeps them, refuses to lose a photo, and names sample words that stay. Keep that.
- **Two new linked halves need each other's `client_id`** (`related_item_client_id`), so `newItem` keeps the id of those. Every other new item gets a fresh one.
- **A theme change is for books only.** For a calendar or a card Mixbook answers a 20-page book.
- **There is no lookup of one sticker or background,** so the ids of the tools carry its size (`artId`).
- **Holidays dated 2011 have no known date.** Never move one to the calendar's year.
- **Mixbook checks nothing about envelopes**: not the recipient, not the size, and not a recipient's address. The tools check or say so.
- **Autofill is for books only.** It answers a server error for everything else.
- **There is no project delete, on purpose.** Mixbook's cannot be undone, so the tools archive. Events and addresses cannot be deleted here either.
- **A coupon that is refused answers 200** and leaves the old one. Compare the cart afterwards.
- `scripts/bundle.mjs` swaps in fontkit's browser version of one file (the bundle does not start without it) and puts the SVG renderer inside the bundle (it is the larger half of it).

- **What rebuilds pages must call `client.versions.add` first** and return `undo_version`. `mixbook_undo` saves old pages as new items (`asNew`), because Mixbook has thrown the old ones away. Undoing a change of the whole book also removes the pages added since, such as those of `mixbook_place_photos`; the preview names them. No page of days is ever kept that way: an event sent as it was read is a server error.
- **`mixbook_arrange_pages` never crops and names every photo it takes off the pages.** Keep both.
- **`perceptual_hash` finds copies and near-copies, not photos of the same thing** (see `SAME_PICTURE` in `src/duplicates.ts`). Near-duplicates are found by the time they were taken.
- **`set_shipping_address` takes any country and ZIP with a 200**, and puts in a ZIP of its own when it does not know the country. Compare the cart afterwards.

## Not known

Whether a book made here prints well (none has been seen yet), how long a sign-in lasts, and how an order looks in `mixbook_list_orders` beyond the fields it asks for.
