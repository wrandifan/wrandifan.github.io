# media log backend

Run locally (from this folder):

    echo ADMIN_KEY=local-test-key > .dev.vars
    npx wrangler d1 execute media-log --local --file schema.sql
    npx wrangler dev --local-upstream 127.0.0.1:8787

Then in the site folder run `python -m http.server` and open http://localhost:8000/media.html

Deploy (once):

    npx wrangler login
    npx wrangler d1 create media-log          # put the printed id in wrangler.toml
    npx wrangler r2 bucket create media-log-images
    npx wrangler d1 execute media-log --remote --file schema.sql
    npx wrangler secret put ADMIN_KEY         # your login key: long and random
    npx wrangler deploy

After later code changes, only `npx wrangler deploy` is needed.
