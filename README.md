# mtarshma-pipeline

Fetch side of the mtarshma deals pipeline. Runs on GitHub Actions because two
sources refuse Cloudflare's IPs.

What it does, every 5 minutes:

1. Reads the four Shopify stores that answer the Worker with 429:
   dream2000.com, moreshopping.com, tawheedwnour.com, tradelinestores.com
   (`/products.json`).
2. Resolves the short links the channel posts carry (3rrood etc.) to their
   final product URL, so the link can be replaced with our own affiliate link.

Output is printed to the run log and uploaded as a 3-day artifact. When the
`INGEST_URL` and `INGEST_TOKEN` secrets are set, the same JSON is POSTed to the
Worker's ingest endpoint. No keys and no collected data live in this repository.

Run it by hand from the Actions tab (`workflow_dispatch`).
