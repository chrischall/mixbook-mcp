# mixbook-mcp

An **unofficial** [Mixbook](https://www.mixbook.com) MCP server for Claude. It finds a design, uploads your photos, makes a photo book, calendar, card, label or wall print, shows you its pages, edits its texts and photos, changes its theme, layouts, backgrounds and stickers, puts birthdays and holidays on a calendar, prints addresses on card envelopes, and puts it in the cart with the real price, on **your own account**.

> **Developed and maintained by AI (Claude Code).** Use at your own discretion.

## Scope & safety

- **It never checks out.** It stops at a filled cart. Payment, checkout and ordering requests are not in the server, and a test fails if one is added.
- **It cannot delete a project.** It archives one, and can bring it back. Deleting photos is permanent and asks first.
- **The page pictures are drawn here**, by the rules of Mixbook's own editor, because Mixbook only has a picture of the front cover. They matched Mixbook's pictures wherever there was one to compare. Maps and Mixbook's logo are left out, and the tool says so. Look through the project on mixbook.com before you order it.
- **Changing the theme makes every page anew**, and Mixbook may change or drop some words, so the tool asks first and lists what changed. You can look at the book in the theme before that.
- **What a tool rebuilds can be undone.** Mixbook keeps no old versions, so this server keeps the pages as they were before its own rebuilds: the last ten for each project, in `.mixbook-mcp/undo` in your home folder (or in the data folder of the host). Those files hold the texts and photo ids of your pages. Changes made on mixbook.com are not kept.
- **Nothing made here has been seen in print yet.** The page layout matches what Mixbook's own editor saves.
- **Putting a card in the cart makes Mixbook add blank envelope projects** to the account.
- **New events and addresses are saved on the account**, and can be deleted only on mixbook.com. Mixbook does not check the address of a recipient.

## Sign-in

Mixbook has no public API or API key. The server uses the "Remember me" sign-in of your browser, in this order:

1. `MIXBOOK_SESSION`, if you set it: the two cookies `remember_me` and `session_version` from mixbook.com, as `remember_me=...; session_version=...`.
2. The sign-in it saved earlier, in `~/.mixbook-mcp/session.json` (readable only by you).
3. Your browser, once: sign in at mixbook.com with **Remember me** ticked, with the [ContextMint Bridge](https://github.com/nullnet-app/contextmint-bridge) extension installed. Run any tool, approve the pair code in the extension, and reload the Mixbook page. It reads the cookies Mixbook's pages send, keeps those two, and does not use the browser again until they stop working.

Those cookies are as good as your password, so never share or commit them. Signing out of Mixbook in that browser may end them. How long they last is not known.

## Configuration

Everything is optional.

| Variable | Purpose |
| --- | --- |
| `MIXBOOK_SESSION` | The two sign-in cookies from mixbook.com, as "remember_me=...; session_version=...". A live credential. Leave it empty to read them once from your signed-in browser through the ContextMint Bridge extension. |
| `MIXBOOK_DISABLE_BRIDGE` | Set to true to use only MIXBOOK_SESSION or the saved sign-in, and never ask the browser. |
| `FETCHPROXY_WS_PORT` | Port of the ContextMint Bridge (default 37149). |
| `MIXBOOK_SESSION_CACHE` | Set to false to stop keeping the sign-in on disk (default true). Off, every restart asks the browser again. |
| `MIXBOOK_SESSION_FILE` | Where the sign-in is kept (default ~/.mixbook-mcp/session.json, under $MCP_DATA_DIR when that is set). |
| `MIXBOOK_UPLOAD_DIR` | The only folder photos are uploaded from on a local install (default ~/Downloads/mixbook-mcp). |
| `MIXBOOK_REQUEST_TIMEOUT_MS` | Timeout of an ordinary request in milliseconds (default 30000). Slow ones, such as uploads, have their own. |

## Tools

| Tool | What it does |
| --- | --- |
| `mixbook_healthcheck` | Check that the sign-in works. |
| `mixbook_list_products` | List the photo books, calendars, cards, labels and wall prints Mixbook sells, with prices. |
| `mixbook_search_themes` | Find designs for a product by name and category, best sellers first, with pictures of the covers. |
| `mixbook_list_photos` | List the photos on the account. |
| `mixbook_upload_photos` | Upload photos to the account (confirm-gated). |
| `mixbook_delete_photos` | Delete photos from the account, permanently (confirm-gated). |
| `mixbook_upload_slots` | Hosted connector: get a signed URL to upload a photo to. |
| `mixbook_list_projects` | List the books and other projects on the account. |
| `mixbook_get_project` | Show a project: its front cover, and the texts and photo slots of every page. |
| `mixbook_show_pages` | Show pictures of any pages of a project, or of a book in another theme before you choose it. |
| `mixbook_create_project` | Start a book, calendar, card, label or wall print from a product and a design, with your photos in it. |
| `mixbook_add_photos` | Add photos to a project, without placing them. |
| `mixbook_autofill` | Have Mixbook lay out the photos of a book that has none on its pages yet (confirm-gated). |
| `mixbook_place_photos` | Put the photos that are on no page yet into the empty slots, or on new pages of a book (confirm-gated when those cost extra). |
| `mixbook_set_text` | Change one text in a project, such as the title on the cover. |
| `mixbook_set_photo` | Put a photo in one slot, cropped to fill it around its middle or another point. |
| `mixbook_set_photos` | The same for many slots in one save. |
| `mixbook_arrange_pages` | Set which photos are on which pages and lay them out whole, with captions; shows the pages first (confirm-gated). |
| `mixbook_find_duplicates` | Find copies and near-duplicates among the photos of a project, with pictures to compare. |
| `mixbook_undo` | Put pages back as they were before a tool rebuilt them (confirm-gated). |
| `mixbook_change_theme` | Put a book in another theme, with its photos and most of its words (confirm-gated). |
| `mixbook_search_layouts` | Find layouts for a page, shown with its own photos and words. |
| `mixbook_set_layout` | Give a page, or two facing pages, another layout. |
| `mixbook_search_art` | Find stickers and backgrounds by a word, or the ones that go with the theme. |
| `mixbook_add_sticker` | Put a sticker on a page. |
| `mixbook_remove_sticker` | Take a sticker off a page. |
| `mixbook_set_background` | Give pages a background picture or color. |
| `mixbook_list_events` | List the holidays and saved events, with the date each has in a calendar. |
| `mixbook_add_events` | Print holidays, birthdays and other events on the days of a calendar. |
| `mixbook_remove_events` | Take events off the days of a calendar. |
| `mixbook_set_events_yearly` | Make saved events repeat every year, or stop it. |
| `mixbook_set_day_photo` | Put a photo on one day of a calendar, zoomed in on a face if you like, or take it off. |
| `mixbook_list_addresses` | List the saved addresses that card envelopes can have. |
| `mixbook_add_address` | Save an address for card envelopes. |
| `mixbook_rename_project` | Rename a project. |
| `mixbook_archive_project` | Put a project away in the archive. |
| `mixbook_restore_project` | Bring a project back from the archive. |
| `mixbook_get_cart` | Show the cart: items, coupon, shipping choices with arrival dates, tax and total. |
| `mixbook_add_to_cart` | Put a project in the cart or change its quantity, and show the total. Cards can have printed envelopes (confirm-gated; never orders). |
| `mixbook_remove_from_cart` | Take an item out of the cart (confirm-gated). |
| `mixbook_set_shipping_method` | Choose a shipping method for the cart. |
| `mixbook_set_shipping_zip` | Set the US ZIP code that tax and shipping are worked out for. |
| `mixbook_apply_coupon` | Use a coupon code on the cart. |
| `mixbook_list_orders` | List the orders on the account. |

## Development

```sh
npm install
npm run build
npm run test:coverage   # typecheck and tests, 100% coverage
```

`docs/MIXBOOK-API.md` describes the two APIs the server uses.

## License

MIT. `dist/bundle.js` includes [resvg-wasm](https://github.com/thx/resvg-js) (MPL-2.0), which draws the page pictures.
