# 0031 · Media intake v1

- **Date:** 4 December 2026
- **Tasks:** 1.31–1.32
- **Decision:** Swayam confirmed both founders approved these settings for the image upload build.

## Upload and output sizes

| Setting | Approved value |
|---|---:|
| Upload session lifetime | 1,800 seconds |
| Maximum image upload | 20 MiB (20,971,520 bytes) |
| Required document-limit field | 10 MiB (10,485,760 bytes) |
| Minimum short edge for gated public images | 1,080 pixels |

Stage 1 Media intake accepts images. The document limit fills the required rule field. JPEG,
PNG, HEIC and WebP follow the DM-15 image vocabulary.

| Variant profile | Long edge (pixels) |
|---|---:|
| `tiny` | 96 |
| `thumb` | 240 |
| `card` | 640 |
| `detail` | 1,280 |
| `zoom` | 2,048 |

Generate the DM-15 variants in AVIF, WebP and JPEG. For usage-specific quality gates, the
resolution check uses the short edge. Staff review covers blur, background consistency,
colour cast and framing under DM-15 §04 and §08.

The production rule becomes effective when a second authorised staff member approves it in
Identity and Media records it with both staff references. R-0002 covers the Atlas deployment
dependency. Test fixtures use synthetic policy records.

The storefront size guidance informed the proposed variants. [Shopify product images](https://help.shopify.com/en/manual/products/product-media/product-media-types) · [Google Merchant Center product images](https://support.google.com/merchants/answer/6324350?hl=en-GB)
