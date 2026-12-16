# Mixbook's APIs: what was seen (2026-12-15)

From Mixbook's public JavaScript (site bundle and editor revision 46defa5b), the GraphQL operations inside the iOS app (5.11.0, build 4992), and live calls on one account with generated pictures. Everything below was seen live unless it says otherwise. The app's own traffic was never recorded.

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

## Text

A text prints from `text_document.flow`, the position of every word. Text saved without it does not print. One page unit is the page's shorter side, an em is the font size / 576, and each side has 3 points of padding. The line breaks and positions `src/text.ts` works out were the same as in 34 layouts saved by Mixbook (largest baseline difference 0.0015). The fonts are at `https://mixbook.s3.amazonaws.com/html-fonts/current/`.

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
