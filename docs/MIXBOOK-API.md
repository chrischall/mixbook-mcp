# Mixbook's APIs: what was seen (2026-12-15)

From Mixbook's public JavaScript (site bundle and editor revision 46defa5b), the GraphQL operations inside the iOS app (5.11.0, build 4992), and live calls on one account with generated pictures. Everything below was seen live unless it says otherwise. The app's own traffic was recorded while it made a calendar (see The app).

## Two APIs, one sign-in

| | REST | GraphQL |
|---|---|---|
| Address | `https://www.mixbook.com/api/v2/…`, and `/api/projects/:id…` for the editor | `https://www.mixbook.com/graphql` |
| Used by | the website | the iOS app (177 operations; introspection is off) |
| Replies | snake_case, in `data` | camelCase, in `data`; errors in `errors[].extensions.code` |
| Better for | pages, saving, photo delete, the cart | products, themes (1 s instead of 8 s), project list, photos, orders, creating with a title, archiving |

GraphQL has no page content, page save, photo delete, project delete or cart change, so both are needed.

**`GET` does not mean read-only** in REST: `my/project/delete`, `my/project/update`, `my/projects/archive`, `my/order/cancel` and `my/cart/set_*` are all `GET`.

Never to be used: `my/payment*`, `my/credit_cards*`, `payment_method*`, gift card orders, subscriptions, `school_campaign_preorder`, `my/account/delete_account*`, `my/order/cancel`.

## The app

It has no better interface than the one used here. Recorded in the iPad app on a Mac, from choosing a calendar design to the open editor:

- The project is made with GraphQL `CreateProject` and `startingMonthYear`, as here, signed in with `Authorization: Bearer`.
- For the pages it opens the website's editor inside the app: `GET /editor?pid=…&isTablet=…`, with the same bearer. From there on it is the website: cookies, `x-csrf-token`, `my/projects/:id/content` and `/configuration`, `/api/events`, `/api/layouts`.
- `ConversionTracking` is a poll for tracking events and can be ignored.

- Order opens `/checkout?pid=…`, the website's review page: `my/pages/cart_add` for the page, `my/cart/preview` for the price, `delivery_estimates/calculate`, and for a card the same choice of blank or printed envelopes. Opening it adds nothing to the cart.

Not recorded: Add to cart, adding an event and the sign-in in the app.

## Changing the design of a project

Recorded in the same editor, and used by `src/design.ts` (live 2026-12-15, on a test book, calendar and card). All of them only fetch; the change itself is the usual `PUT /api/projects/:id`.

| For | Request |
|---|---|
| Another theme | `POST /api/v2/creation/generate_change_theme_preview` {project_id, template_id, scope: "full"} answers `preview`, every page in the new theme with the photos placed, all without ids. Books only: for a calendar or card it answers a 20-page book |
| Layouts | `GET /api/layouts?product_id&project_template_id`: 1,178 for a book (7 MB), 127 for a calendar or card. `/api/layouts/rank` gives almost the same order, so it is not used |
| Cover designs | `GET /api/layouts/cover_layouts_by_origin_tag_group?project_id`: a front and a back cover in each, 53 to 76 |
| "Shuffle" of the cover | `GET /api/layouts/generate_cover_layouts?project_id`. Not used: no fixed ids, and nothing for calendars and cards |
| Stickers | `GET /api/stickers?q&limit&offset&project_id` (a 500 without `q`), `/api/stickers/recommended?theme_id` |
| Backgrounds | `GET /api/backgrounds?q&limit&offset&project_id`, `/api/backgrounds/recommended?theme_id` |
| Ready-made captions | `GET /api/text_captions`, short and long, in 10 categories. Not used |

- `theme_id` is `template.theme.id` of the project, not the template's id. `/stickers/:id` and `/backgrounds/:id` are 404.
- **A theme change keeps the photos on the pages and loses some words.** Photos on no page stay so, and empty slots go. "Own words 3" became "OWN WORDS" and "2" in one theme and the cover title went in another. Capitals follow the theme.
- **A layout has a sample in it:** photo slots may hold a photo, and text boxes words such as "THE HARPER FAMILY" or a school's name. A theme's layout for a cover has the position of that cover. The plain ones have empty text boxes without a look, and for calendars and cards without a document.
- A two-page layout has two pages. The halves of a picture across them name each other in `related_item_client_id`, also in the save.
- `aspect_ratio` of a layout can differ from the product's. Photos and boxes are then stretched to the page; of texts and stickers only the place changes.
- The editor puts a photo in the slot whose shape is nearest, with a bonus of 2 for the same orientation, slot by slot.
- A background goes 0.035625 past each edge. The editor mirrors a picture on left pages and the spine, and changes the spine with the front cover. A layout does not change the spine.
- **The colors of a picture are one color matrix** (`effects[0]`): the saved `color_matrix`, then saturation, tint, luminance, contrast, and last `color`, which makes a sticker all one color. A less opaque `color` gives a lighter one: white at 0.3 is plain white. `src/render.ts` gives the same numbers as the editor's code, and the same picture as Mixbook for a card cover with a white sticker and a book cover with a tinted photo.

**Two editors can be open on one project.** The editor saves by itself, also when it closes. A page that did not change is sent as its id only, so the save of one editor kept the change that another had made to a different page. Two changes to the same page were not tried. `POST /api/projects/:id/heartbeat` {from, build_number} answers `is_stale_version` and the photos added since.

## Sign-in

- The credential is two cookies together, `remember_me` and `session_version`. Neither shows an expiry date; how long they really last is not known.
- `GET my/sessions/current` with them returns `id`, `login`, `authenticity_token` (sent as `x-csrf-token`), `oauth_token` and `oauth_token_secret` (both needed by an upload). Signed out: 403 `{"error":"Not authorized."}`. GraphQL says `UNAUTHORIZED` or `INVALID_CREDENTIALS`.
- GraphQL's `signInData.accessToken` is a token without an expiry that works as `Authorization: Bearer` on GraphQL and most REST reads. REST `my/projects/list` answered 403 with it, and `my/photos/batch_destroy` 400, so the cookies are used instead.
- `POST my/sessions` {login, password, remember_me, altcha} (not tried) has a bot check, Altcha. Never solve it. GraphQL has `passwordAuthentication` (not tried).

## Making a book

1. **Upload**: `POST https://upload.mixbook.com/upload/photo?version=2`, multipart `Filedata`, `Filename`, `uid`, `oauth_token`, `oauth_token_secret`, `session_uuid`, header `x-correlation-id`. Answers `{id, photo: [id, name, width, height, …]}`. Camera rotation is applied.
2. **Create**: GraphQL `createProject`. The template's `productGroupId` must be the product's (books: 2 square, 3 portrait, 4 landscape), and `tagGroupId` one of the template's. All seven kinds were created this way.
3. **Lay out**: `POST /api/projects/:id/autofill` works out the pages and stores nothing. It places only photos that are not placed yet. On a filled book it returned no layout, or one that removed the placed photos and reset the title. GraphQL `autofillProject` stores by itself, and cut a 20-page book to 3 pages (the product needs 9). For a calendar, card, label or wall print, autofill is a 500, so `mixbook_place_photos` fills the slots itself.
4. **Read**: `GET my/projects/:id/content`.
5. **Save**: `PUT /api/projects/:id?clientSessionId=<uuid>` with `{project: {…, pages, modified_at}, trigger}`; `trigger` is `autosave` or `autofill`.
   - A page left out is deleted. An unchanged page is `{id, client_id: "page-<id>"}`; an unchanged item is `{id, client_id, type}`.
   - A new item has no `id`, a new `client_id`, and its photo, sticker and background as `{id}`; `logo` becomes `logo_id`. A background goes without `overflow`, `type` and `related_item_*`.
   - An old `modified_at` is a 409.
6. **Cart**: `POST my/cart/sync_item` {project_id, product_id, quantity, cart_item_id}; 0 removes. It accepts a book with too few pages, and cards in a quantity the website does not offer (1, 7). A card in the cart adds a blank project of type `ENVELOPE` to the account. `GET my/cart/set_shipping_method?shipping_option_id=`. `GET my/cart/set_coupon?coupon_code=` answers 200 to a wrong code and keeps the old one.

Positions: -1 front cover, -2 back cover, -3 spine, -4 and -5 inside the jacket, -6 and -7 inside a folded card, then 1 and up. A calendar page is -(month × 1000 + year × 10 + side), so -1272 is January 2027, the side with the days. Only the front cover is drawn as a picture (`coverUrl`), some seconds after a change. `creation/page_preview` answered `success: false` to everything tried.

A picture across two pages is two items, one on each page, that name each other in `related_item_id`. Both must be changed.

A project id that does not exist is a 404. `archiveProject` and `restoreProject` undo each other, and the `ALL` filter lists archived projects too. After REST `my/project/delete`, a restore fails: it is permanent.

## Calendars

`createProject` takes `startingMonthYear: "March 2027"`. The new calendar is not finished until the editor opens it, or `finishCalendar` in `src/calendar.ts` does the same:

- A month that the design has no page for (January and February of 2028 in a calendar from March 2027, and all of them in some old designs) has no `page_month_item`. The editor adds one: 0.5625 in from the sides, 1 in from the top (14/11 in when the page is 14 in wide or more), 0.75 in from the bottom, Century Gothic 10.
- The texts Mixbook fills in (`variable="…calendarMonth…"` in the document) have the year of the first month on every page.
- The editor also adds Mixbook's logo. This server does not.

**Events** are saved on the account. `POST /api/events?event[name]=&event[start_time]=Sun, 14 Mar 2027 00:00:00 GMT&event[repeat_annually]=` makes one; `PUT /api/events/:id` with the same three fields changes one (the date is kept as given, also with the repeat on; live 2026-12-16); `GET /api/events?offset=&limit=` lists them. `GET /api/events/holidays/:year/:month` has the holidays of the year from that month. **Some come with their date in 2011**, because Mixbook does not know the coming one (Martin Luther King Day, Presidents' Day, Ash Wednesday and Ramadan for a calendar from March 2027), so those are never placed.

**On a day**, an event is a `page_event_text_item` (`event_id`, `date`) and a photo a `page_month_photo_item` (`start_date`), after the grid in the list: photos, then events. Dates are sent like `Wed, 17 Mar 2027 00:00:00 GMT` and come back as `2027-03-17`. The number of the day is drawn on top of both. The editor sets the `fill_alpha` of an event's style to 0.5 while its day has a photo (a light strip behind the name) and to 0 without one. An event from the Mac app has a text without `text-align`. The first event stands at the foot of the day's cell and the next ones on top of it. An event sent back with the `event` object it was read with and a changed place is a 500; without that object it is saved.

## Photos of a project

`projects/:id/content` has for each photo, besides its size and copies (live 2026-12-16):

- `taken_at` (the camera's clock, without a zone) and `location_latitude` and `location_longitude` (degrees, as text, or null).
- `perceptual_hash`, 16 hexadecimal digits. Of 75 photos, copies and second shots from the same spot differed in 0 to 6 of the 64 bits. Other photos of one moment differed in 14 to 32, and so did unrelated ones.
- `is_duplicate`, which was set on one of three copies. It is not used here.
- `focus_point` {rel_x, rel_y}, `faces`, `saliency_area`, `score` and `dominant_color`. `faces` was mostly empty.

## Cards and envelopes

A card's envelope is a part of its cart item: `sync_item` with `envelope: {product_id, styles: {font: {family_name, color}, format: "Standard"}, return_address_enabled: "on", return_address_id, recipient_address_enabled: "on", recipient_address_ids}`. Only `GET /api/v2/products` lists envelopes (`base_type_id` 150): blank ones (5000 to 5004) are free, printed ones (5100 to 5104) were 25 cents each, in the sizes of the cards.

- Every recipient gets a printed envelope; the cards left over get a blank one, without a return address. With only a return address, all of them are printed.
- `sync_item` without `envelope` keeps what is there. `{product_id}` of a blank one takes the printing off.
- **Mixbook accepts a recipient that does not exist and an envelope of the wrong size**, so `mixbook_add_to_cart` checks both.

Addresses: `my/addresses/recipients` and `my/addresses/list` (the user's own). An envelope takes either for either. `my/addresses/create` with `validate: true` refuses an address that does not exist, with a 200, `success: false` and `errors.base: "AddressInvalidOrPartiallyVerified"`. **With `recipient: true` it checks nothing** and saves 99999 Nowhere Blvd.

## Cart and checkout

`GET my/cart/set_shipping_address?postal_code=&country=` sets what tax and shipping are worked out for. **`country` is the full name, "United States".** With `US`, or a country it does not know, it answers 200 and takes ZIP 98101. It also takes a ZIP that does not exist. Canada keeps no postal code.

**Nothing below is in this server, and it must stay that way.** It was recorded, names only, while a person placed an order in the browser (2026-12-16).

1. `/checkout/cart` is the cart; `/cart` is a 404. `GET coupons/apply?code=` checks a coupon before `my/cart/set_coupon`.
2. The payment page reads `payment_method`, `payment_method/braintree_client_token`, `my/payment`, `my/account/gift_card_balance`, `my/credit_cards` and `my/addresses/list`.
3. `GET my/addresses/autocomplete?query=`, then `POST my/addresses/create`.
4. `PUT my/payment/sync` {data: {apply_gift_card_balance, payment_method_type, save_card, address_id, coupon_code, shipping_option_id}} answers the address, the shipping choices and the totals. Without `address_id` it was a 500.
5. The card goes from Braintree's own frame to Braintree, which gives a token.
6. **`POST my/payment/order` places the order** and answers {success, order_id, total_price_cents, currency}.
7. `/checkout/confirm?oid=` reads `my/order/details?id=`. The cart is empty then.

Not seen: PayPal, Google Pay, gift cards, a saved card, and a card that is declined.

## Text


A text prints from `text_document.flow`, the position of every word. Text saved without it does not print. One page unit is the page's shorter side, an em is the font size / 576, and each side has 3 points of padding. The line breaks and positions `src/text.ts` works out were the same as in 34 layouts saved by Mixbook (largest baseline difference 0.0015). The fonts are at `https://mixbook.s3.amazonaws.com/html-fonts/current/`.

Old designs have texts with no `text_document`, only `text` in the markup of the Flash editor (`<P ALIGN="LEFT"><FONT FACE="Trebuchet MS" SIZE="20">JUNE</FONT></P>`). `src/old-text.ts` converts them as the editor does. **A saved page whose first item is such a text, sent by its id only, is a 500**, so that one is sent converted.

## Products

GraphQL `products { books calendars cards canvasPrints metalPrints acrylicPrints posterPrints labels }`. Only cards have price steps (`pricing.tiers`, from 5 to 250 in fives; some start at 15). Wall prints have one blank design with one slot. Two metal prints (16 x 20 and 20 x 16 in) had no design at all.

## Drawing a page (`src/render.ts`)

The rules are those of the editor. They were compared with Mixbook's own covers of a book, a card, a calendar and a label, and with its pictures of three inside pages of a design (`media.mixbook.com/images/templates/<template>_1_<position>_l.jpg`): the layout, fonts and word positions were the same.

- The page's proportions are `intended_product.effective_aspect_ratio`, not width / height. The shorter side is 1.
- `rel_x` and `rel_y` are an item's center, counted from the center of the page; it turns about its top left corner.
- A border is as thick as `border_thickness` and lies inside the box. Foil is always on top.
- A calendar's days are drawn by the editor, not saved: 7 columns, 6 rows, and the months before and after in the last two cells.

## All REST actions of the website

From the site bundle. Most were never called.

| Action | Verb | Path |
|---|---|---|
| AcceptCollaborationInvite | GET | `collaborate/accept` |
| AcceptCollaborationRequest | GET | `my/invitation_requests/accept_collaboration` |
| AcceptContributeRequest | GET | `my/invitation_requests/accept_contribute` |
| AcceptPurchaseInviteByCode | PUT | `purchase_invite/:purchase_invite_id/accept` |
| AddFavoriteProjectTemplates | GET | `favorites/project_templates/add` |
| AddPhotosToAlbum | POST | `my/albums/:id/add_photos` |
| AddPhotosToProject | POST | `my/projects/:project_id/add_photos` |
| AddressesAutocomplete | GET | `my/addresses/autocomplete` |
| ApplyCoupon | GET | `coupons/apply` |
| ArchiveMyProject | GET | `my/projects/archive` |
| AuthViaPhoneNumber | POST | `phone_auth/auth_via_phone_number` |
| AuthViaPhoneNumberAndOtp | POST | `phone_auth/auth_via_phone_number_and_otp` |
| AutocreateDefaults | GET | `my/project/autocreate_defaults` |
| AutofillPreview | POST | `creation/autofill_preview` |
| CalculateMoments | GET | `my/project/calculate_moments` |
| CancelMyOrder | GET | `my/order/cancel` |
| CartPreview | GET | `my/cart/preview` |
| ChangeMyAlbum | PUT | `my/albums/:id` |
| CopyMyProject | GET | `my/project/copy` |
| CouponHints | GET | `my/cart/coupon_hints` |
| CreateIterableJwt | POST | `iterable_jwt` |
| CreateMemoryExplorerToken | POST | `my/account/create_jwt_token` |
| CreateMemoryReel | POST | `my/animated_projects` |
| CreateMovieFeedback | POST | `movies/:movie_id/feedback` |
| CreateMovieInvite | POST | `my/movie_invites` |
| CreateMyAddress | POST | `my/addresses/create` |
| CreateMyAddresses | POST | `my/addresses/create_addresses` |
| CreateMyAddressesFromFile | POST | `my/addresses/create_from_file` |
| CreateMyAlbum | POST | `my/albums` |
| CreateMyCreditCard | POST | `my/credit_cards` |
| CreateMySession | POST | `my/sessions` |
| CreateProject | POST | `my/projects` |
| CreatePurchaseInvites | POST | `purchase_invite` |
| CreateSalesforceForm | POST | `salesforce_forms` |
| CreateSchoolApplication | POST | `school_applications` |
| CreateSchoolCampaignPreorder | POST | `school_campaign_preorder` |
| CreateSetupIntent | POST | `my/credit_cards/create_setup_intent` |
| CreateSubscription | POST | `subscriptions` |
| CreateUploadSession | POST | `my/upload_sessions` |
| CreateUser | POST | `users` |
| CreateVolumeInquiry | POST | `volume_discounts_inquiries` |
| CreateWebPushToken | POST | `web_push_tokens` |
| CreateWeddingSampleKitRequest | POST | `wedding_sample_kit_requests` |
| DeleteMyAccount | POST | `my/account/delete_account` |
| DeleteMyAccountConfirmation | POST | `my/account/delete_account_confirmation` |
| DeleteMyAddress | POST | `my/addresses/delete` |
| DeleteMyAddresses | POST | `my/addresses/delete_addresses` |
| DeleteMyAlbum | DELETE | `my/albums/:id` |
| DeleteMyProject | GET | `my/project/delete` |
| DestroyMovieInvite | DELETE | `my/movie_invites/remove_by_email` |
| DestroyMyCreditCard | DELETE | `my/credit_cards/:id` |
| DestroyMyCurrentSession | DELETE | `my/sessions/current` |
| DestroyMyPhotos | POST | `my/photos/batch_destroy` |
| EmailProjectUploadLink | POST | `my/projects/:project_id/email_upload_link` |
| FillProjectFrontCovers | POST | `creation/fill_project_front_covers` |
| FillProjectTemplate | POST | `creation/fill_project_template` |
| FinalizeSetupIntent | POST | `my/credit_cards/finalize_setup_intent` |
| FlushConversionEvents | POST | `conversion_events/flush` |
| GenerateChangeThemePreview | POST | `creation/generate_change_theme_preview` |
| GetAltchaChallenge | GET | `altcha/challenge` |
| GetAssembledData | GET | `assembled` |
| GetAuthComponent | GET | `components/auth` |
| GetBookProductPickerComponent | GET | `components/books_product_picker` |
| GetBookTagGroups | GET | `tag_groups/books` |
| GetBookTypes | GET | `product/book_types` |
| GetBraintreeClientToken | GET | `payment_method/braintree_client_token` |
| GetCalendarTagGroups | GET | `tag_groups/calendars` |
| GetCardIndexPage | GET | `pages/card_index` |
| GetCardProductPickerComponent | GET | `components/cards_product_picker` |
| GetCardTagGroups | GET | `tag_groups/cards` |
| GetCartRecommendedCrossSellItems | GET | `my/cart/recommended_cross_sell_items` |
| GetCollaborationInvite | GET | `collaborate/index` |
| GetCountries | GET | `countries` |
| GetCoupon | GET | `coupons/show` |
| GetCoupons | GET | `coupons` |
| GetCsrfToken | GET | `my/sessions/csrf_token` |
| GetCurrentVisit | GET | `current_visit` |
| GetCurrentVisitor | GET | `visitors/current` |
| GetDeliveryEstimates | GET | `delivery_estimates/calculate` |
| GetDetailedProducts | GET | `detailed-products` |
| GetFeatures | GET | `features` |
| GetGenArt | GET | `gen_arts/:id` |
| GetGenBooksProjectCandidate | GET | `gen_books_project_candidates/:id` |
| GetGenBooksProjectCandidatePagePreview | GET | `gen_books_project_candidates/:id/page_preview` |
| GetKustomerData | GET | `kustomer` |
| GetLocalizedStores | GET | `localized_stores` |
| GetMagazine | GET | `magazines/:id` |
| GetMainPage | GET | `pages/main` |
| GetMarketProducts | GET | `market_products` |
| GetMixie | GET | `mixie` |
| GetMobileUpload | GET | `pages/mobile_upload` |
| GetMovie | GET | `movies/:id` |
| GetMyAccountDetails | GET | `my/account/details` |
| GetMyAccountEmailPreferences | GET | `my/account/email_preferences` |
| GetMyAccountGiftCardBalance | GET | `my/account/gift_card_balance` |
| GetMyAccountGiftCardBalanceTransactions | GET | `my/account/gift_card_balance_transactions` |
| GetMyAlbums | GET | `my/albums` |
| GetMyCart | GET | `my/cart/show` |
| GetMyCartAddPage | POST | `my/pages/cart_add` |
| GetMyCoupon | GET | `my/coupons/current` |
| GetMyCurrentSession | GET | `my/sessions/current` |
| GetMyInvitationRequests | GET | `my/invitation_requests/list` |
| GetMyOrderDetails | GET | `my/order/details` |
| GetMyPayment | GET | `my/payment` |
| GetMyPhoto | GET | `my/photos/:id` |
| GetMyPhotoImportToken | GET | `my/photo_import_tokens` |
| GetMyPhotos | POST | `my/photos` |
| GetMyPhotosSummary | GET | `my/photos/summary` |
| GetMyProjectChecks | GET | `my/projects/check` |
| GetMyProjectCopyStatus | GET | `my/project/copy_status` |
| GetMyProjectDetails | GET | `my/project/details` |
| GetMyProjects | POST | `my/projects/list` |
| GetMyRecentPhotos | GET | `my/photos/recent` |
| GetMySchoolCampaign | GET | `my/school_campaigns/:id` |
| GetMySchoolCampaignOrders | GET | `my/school_campaign_orders` |
| GetMyShipmentTrackingUrl | GET | `my/shipments/tracking_url` |
| GetMySubscriptions | GET | `my/subscriptions` |
| GetPaymentMethods | GET | `payment_method` |
| GetPendingRequestsCount | GET | `my/projects/pending_requests_count` |
| GetPhoneAuthCountries | GET | `countries/phone_auth` |
| GetProductCatalogItems | GET | `product_catalog` |
| GetProductColors | GET | `product/colors` |
| GetProductCoverTypes | GET | `product/cover_types` |
| GetProductFoilTypes | GET | `product/foil_types` |
| GetProductFormatTypes | GET | `product/format_types` |
| GetProductGenders | GET | `product/gender` |
| GetProductPaperTypes | GET | `product/paper_types` |
| GetProductShippingEstimation | GET | `product/shipping_estimation/:id` |
| GetProductTemplateMaleRecipients | GET | `product/template_male_recipients` |
| GetProductTemplateRecipients | GET | `product/template_recipients` |
| GetProductTemplateStyles | GET | `product/template_styles` |
| GetProductTrimTypes | GET | `product/trim_types` |
| GetProductTypes | GET | `product/types` |
| GetProducts | GET | `products` |
| GetProjectConfiguration | GET | `my/projects/:project_id/configuration` |
| GetProjectContent | GET | `my/projects/:project_id/content` |
| GetProjectEditAccess | GET | `my/projects/:project_id/edit_access` |
| GetPurchaseInviteByCode | GET | `purchase_invite/:id` |
| GetRecentlyDeliveredOrders | GET | `recent_order_activity/delivered_orders` |
| GetSchoolApplication | GET | `school_applications` |
| GetSchoolCampaignOrderSummary | GET | `school_campaign_order_summary` |
| GetSchoolCampaignOrderTransactionDetails | GET | `school_campaign_order_summary/details` |
| GetSchoolCampaignPreorder | GET | `school_campaign_preorder` |
| GetSchoolCampaignPreorderPaymentSummary | GET | `school_campaign_preorder/payment_summary` |
| GetShippingOptionMappings | GET | `shipping_option_mappings` |
| GetShippingOptions | GET | `shipping_options` |
| GetShippingOptionsPrices | GET | `shipping_options_prices/index` |
| GetTagGroups | GET | `tag_groups` |
| GetTemplate | GET | `templates/:id` |
| GetThemeAutoCreateBlockedTemplateIds | GET | `themes/:theme_id/auto_create_blocked_template_ids` |
| GetThemeDescription | GET | `themes/:theme_id/description` |
| GetThemes | GET | `themes` |
| GetTools | GET | `tools` |
| GetWeddingCollectionPage | GET | `pages/wedding_collection` |
| GetZendeskCustomer | GET | `zendesk/customer` |
| GetZendeskData | GET | `zendesk` |
| GiftCardDeliver | POST | `gift_card_delivery/deliver` |
| GiftCardPdfPrint | GET | `gift-cards/:code/print` |
| GiftCardRedeem | POST | `gift_card_redeem/redeem` |
| GiftCardValidate | GET | `gift_card_redeem/validate` |
| HasMemoryEpisode | GET | `my/project/has_memory_episode` |
| IgnoreCollaborationRequest | GET | `my/invitation_requests/ignore_collaboration` |
| IgnoreContributeRequests | GET | `my/invitation_requests/ignore_contribute` |
| InitStoryGeneration | POST | `my/project/init_story_generation` |
| InviteMyProjectContributor | GET | `my/project/invite_contributor` |
| LeaveMyProject | GET | `my/projects/leave` |
| ListFavoriteProjectTemplates | GET | `favorites/project_templates/list` |
| ListMyAccountOrders | GET | `my/account/orders` |
| ListMyAddresses | GET | `my/addresses/list` |
| ListMyCreditCards | GET | `my/credit_cards` |
| ListMyRecipients | GET | `my/addresses/recipients` |
| LogosIndex | GET | `logos` |
| MarkAlbumAsSeen | POST | `my/albums/:id/mark_as_seen` |
| MusicTracksIndex | GET | `music_tracks` |
| Oauth2AccessToken | POST | `oauth2/access_token` |
| Oauth2AuthorizedRedirect | POST | `oauth2/authorized_redirect_uri` |
| OrderGiftCard | POST | `gift_card_orders` |
| OrderPayment | POST | `my/payment/order` |
| PagePreview | POST | `creation/page_preview` |
| PrivacyConsentCreateTranscendToken | POST | `my/privacy_consent/transcend_token` |
| ProlongTrackingSession | POST | `tracking_sessions/prolong` |
| RemoveFavoriteProjectTemplates | GET | `favorites/project_templates/remove` |
| RemoveMyProjectContributor | GET | `my/project/remove_contributor` |
| RemovePhotosFromAlbum | POST | `my/albums/:id/remove_photos` |
| RequestFixLocalPhotosPushNotification | POST | `my/projects/:project_id/request_fix_local_photos_push_notification` |
| RequestMyProjectCollaboration | GET | `my/project/request_collaboration` |
| ResetPasswordChangePassword | POST | `account/reset_password/change_password` |
| ResetPasswordSendEmail | GET | `account/reset_password/send_email` |
| RestoreMyProject | GET | `my/projects/restore` |
| SetCartCoupon | GET | `my/cart/set_coupon` |
| SetCartLoyaltyProgramCode | POST | `my/cart/set_loyalty_program_code` |
| SetCartShippingAddress | GET | `my/cart/set_shipping_address` |
| SetCartShippingMethod | GET | `my/cart/set_shipping_method` |
| ShareMyProject | GET | `my/project/share` |
| ShowEmailPreferences | GET | `email_preferences` |
| ShowMyInvitationRequest | GET | `my/invitation_requests/show` |
| StoryCost | GET | `my/project/story_cost` |
| SyncCartItem | POST | `my/cart/sync_item` |
| SyncGiftCardCheckout | POST | `gift_card_orders/sync_gift_card_checkout` |
| SyncPayment | PUT | `my/payment/sync` |
| TrackForceFlexProjectSwitch | GET | `my/projects/track_flex_switch` |
| TrackingEvents | POST | `tracking_events/track` |
| TrackingEventsFlush | POST | `tracking_events/destinations/flush` |
| UpdateEmailPreferences | PUT | `email_preferences` |
| UpdateFeaturesState | POST | `features/batch_update_state` |
| UpdateMovieFeedback | PUT | `movies/:movie_id/feedback/:id` |
| UpdateMovieViewPermissions | PUT | `movies/:id/view_permissions` |
| UpdateMyAccountDetails | POST | `my/account/update_details` |
| UpdateMyAddress | POST | `my/addresses/update` |
| UpdateMyPrivacyConsent | PUT | `my/privacy_consent/update_consent` |
| UpdateMyProject | GET | `my/project/update` |
| ValidateAnimatedProjectViewKey | GET | `my/animated_projects/:id/validate_animated_project_view_key` |
| VolumeSalesTracking | POST | `volume_sales_tracking` |
