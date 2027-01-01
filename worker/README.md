# media log backend

Run locally (from this folder):

    echo SESSION_SECRET=any-local-string > .dev.vars
    npx wrangler d1 execute media-log --local --file schema.sql
    npx wrangler dev --local-upstream 127.0.0.1:8787

Then in the site folder run `python -m http.server` and open http://localhost:8000/media.html

Deploy (once):

    npx wrangler login
    npx wrangler d1 create media-log          # put the printed id in wrangler.toml
    npx wrangler r2 bucket create media-log-images
    npx wrangler d1 execute media-log --remote --file schema.sql
    npx wrangler secret put GITHUB_CLIENT_SECRET   # from the GitHub OAuth app
    npx wrangler secret put SESSION_SECRET         # any long random string
    npx wrangler deploy

After later code changes, only `npx wrangler deploy` is needed.

Login is GitHub OAuth (callback https://api.wrandi.fans/callback), limited to OWNER_ID in wrangler.toml.
It only works on the live site. Changing SESSION_SECRET logs every device out.
