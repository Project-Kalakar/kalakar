# apps

The user interfaces (plan §B3). Each app talks only to its own BFF, never to a service.

| Folder | What | Stage |
|---|---|---|
| `web-buyer/` | Next.js: the public site, then checkout | 1, checkout 3 |
| `web-admin/` | React + Vite: the staff console | 1 |
| `web-ops/` | React + Vite: the hub console | 2 |
| `web-artisan/` | Artisan client (placeholder) | after launch |
| `web-corporate/` | Corporate portal (placeholder) | after launch |

Package names: `@kalakar/<folder>`, for example `@kalakar/web-buyer`.
Apps may import only from `packages/` (the folder-boundary check enforces it).
