const ORIGINS = /^(https:\/\/wrandi\.fans|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const IMAGE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const MAX_IMAGE = 10 * 1024 * 1024;
const TYPES = ["album", "show", "vn", "game", "book"];

class Fail extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const text = (html) =>
  String(html || "")
    .replace(/<[^>]*>|\[\/?[a-z]+(=[^\]]*)?\]/gi, "")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .trim();

const details = (pairs) => pairs.filter(([, value]) => value);

async function getJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Fail(502, `${new URL(url).hostname} returned ${response.status}`);
  return response.json();
}

const vndb = (filters, fields) =>
  getJson("https://api.vndb.org/kana/vn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filters, fields, results: 10 }),
  }).then((data) => data.results);

// IGDB (games) signs in through a Twitch developer app. Used once IGDB_CLIENT_ID and _SECRET are set.
const hasIgdb = (env) => Boolean(env.IGDB_CLIENT_ID && env.IGDB_CLIENT_SECRET);
let igdbToken; // { value, expires }, reused while this worker stays warm

async function igdb(env, query) {
  if (!igdbToken || igdbToken.expires < Date.now()) {
    const auth = await getJson("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: env.IGDB_CLIENT_ID, client_secret: env.IGDB_CLIENT_SECRET, grant_type: "client_credentials" }),
    });
    igdbToken = { value: auth.access_token, expires: Date.now() + (auth.expires_in - 60) * 1000 };
  }
  return getJson("https://api.igdb.com/v4/games", {
    method: "POST",
    headers: { "Client-ID": env.IGDB_CLIENT_ID, Authorization: `Bearer ${igdbToken.value}` },
    body: query,
  });
}

const unixDay = (seconds) => (seconds ? new Date(seconds * 1000).toISOString().slice(0, 10) : "");

// Open Library needs no key, only a User-Agent naming the app. It files a translated book under its
// original title, so take the title and cover from the English edition when there is one.
const openLibrary = (query) =>
  getJson(`https://openlibrary.org/search.json?lang=en&fields=key,title,author_name,first_publish_year,cover_i,number_of_pages_median,editions,editions.title,editions.cover_i&${query}`, {
    headers: { "User-Agent": "media-log" },
  }).then((data) => data.docs.map((book) => {
    const english = book.editions?.docs?.[0];
    return { ...book, title: english?.title || book.title, cover_i: english?.cover_i || book.cover_i };
  }));

const ranobeDb = (path) => getJson(`https://ranobedb.org/api/v0/${path}`, { headers: { "User-Agent": "media-log" } });

const aniList = (query, variables) =>
  getJson("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  }).then((response) => response.data);

// Each source: search(query) lists matches, fetch(id) returns the full metadata.
const SOURCES = {
  // Three catalogues, told apart by id: r<n> RanobeDB, al<n> AniList, OL<n>W Open Library.
  book: {
    async search(q) {
      const term = encodeURIComponent(q);
      const [ranobe, anilist, open] = await Promise.allSettled([
        ranobeDb(`series?limit=8&q=${term}`),
        aniList("query ($q: String) { Page(perPage: 6) { media(search: $q, type: MANGA, format: NOVEL, isAdult: false) { id title { romaji english } startDate { year } } } }", { q }),
        openLibrary(`limit=6&q=${term}`),
      ]);
      if ([ranobe, anilist, open].every((r) => r.status === "rejected")) throw ranobe.reason;
      return [
        ...(ranobe.value?.series || []).map((b) => ({ id: `r${b.id}`, label: `${b.title} (light novel, ${b.volumes?.count || "?"} vols · RanobeDB)` })),
        ...(anilist.value?.Page.media || []).map((m) => ({ id: `al${m.id}`, label: `${m.title.english || m.title.romaji} (${m.startDate.year || "?"} · AniList)` })),
        ...(open.value || []).map((b) => ({
          id: b.key.split("/").pop(),
          label: `${b.title} - ${(b.author_name || ["unknown author"])[0]} (${b.first_publish_year || "?"} · Open Library)`,
        })),
      ];
    },
    async fetch(id) {
      if (id.startsWith("r")) {
        const { series } = await ranobeDb(`series/${id.slice(1)}`);
        const staff = (role) => [...new Set(series.staff.filter((p) => p.role_type === role).map((p) => p.romaji || p.name))].join(", ");
        const cover = series.books.find((b) => b.image && !b.image.nsfw)?.image.filename; // public page
        const start = String(series.c_start_date || "");
        return {
          title: series.title,
          subtitle: staff("author"),
          cover: cover ? `https://images.ranobedb.org/${cover}` : "",
          url: `https://ranobedb.org/series/${series.id}`,
          description: text(series.book_description?.description || series.description),
          details: details([
            ["released", /^\d{8}$/.test(start) ? `${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6)}`.replace(/(-99)+$/, "") : ""],
            ["artist", staff("artist")],
          ]),
          list: { label: "volumes", entries: series.books.map((b) => b.title) },
        };
      }
      if (id.startsWith("al")) {
        const { Media: m } = await aniList(
          "query ($id: Int) { Media(id: $id) { siteUrl title { romaji english } description startDate { year month day } coverImage { extraLarge } staff(perPage: 4, sort: [RELEVANCE]) { edges { role node { name { full } } } } } }",
          { id: Number(id.slice(2)) });
        const { year, month, day } = m.startDate;
        return {
          title: m.title.english || m.title.romaji,
          subtitle: m.staff.edges.filter((e) => /story/i.test(e.role)).map((e) => e.node.name.full).join(", "),
          cover: m.coverImage.extraLarge,
          url: m.siteUrl,
          description: text(m.description),
          details: details([["released", [year, month, day].filter(Boolean).map((n) => String(n).padStart(2, "0")).join("-")]]),
        };
      }
      const [book] = await openLibrary(`q=key:/works/${id}`);
      if (!book) throw new Fail(404, "book not found");
      return {
        title: book.title,
        subtitle: (book.author_name || []).join(", "),
        cover: book.cover_i ? `https://covers.openlibrary.org/b/id/${book.cover_i}-L.jpg` : "",
        url: `https://openlibrary.org/works/${id}`,
        details: details([["released", String(book.first_publish_year || "")], ["pages", book.number_of_pages_median]]),
      };
    },
  },
  album: {
    async search(q) {
      const link = q.match(/music\.apple\.com\/([a-z]{2})\/album\/(?:[^/?#]+\/)?(\d+)/i);
      if (link) {
        const [, country, id] = link;
        const sourceId = country.toLowerCase() === "us" ? id : `${country.toLowerCase()}-${id}`;
        const album = await SOURCES.album.fetch(sourceId);
        return [{ id: sourceId, label: `${album.title} - ${album.subtitle}` }];
      }
      const data = await getJson(`https://itunes.apple.com/search?entity=album&limit=10&term=${encodeURIComponent(q)}`);
      return data.results.map((a) => ({
        id: a.collectionId,
        label: `${a.collectionName} - ${a.artistName} (${(a.releaseDate || "").slice(0, 4)})`,
      }));
    },
    async fetch(sourceId) {
      const [id, country = "us"] = String(sourceId).split("-").reverse();
      const { results } = await getJson(`https://itunes.apple.com/lookup?entity=song&id=${id}&country=${country}`);
      const album = results.find((r) => r.wrapperType === "collection");
      if (!album) throw new Fail(404, "album not found");
      return {
        title: album.collectionName,
        subtitle: album.artistName,
        cover: (album.artworkUrl100 || "").replace("100x100", "600x600"),
        url: album.collectionViewUrl,
        details: details([
          ["released", (album.releaseDate || "").slice(0, 10)],
          ["genre", album.primaryGenreName],
          ["label", album.copyright],
        ]),
        list: { label: "tracks", entries: results.filter((r) => r.wrapperType === "track").map((t) => t.trackName) },
      };
    },
  },
  show: {
    async search(q) {
      const data = await getJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);
      return data.map(({ show }) => ({ id: show.id, label: `${show.name} (${(show.premiered || "?").slice(0, 4)})` }));
    },
    async fetch(id) {
      const show = await getJson(`https://api.tvmaze.com/shows/${id}?embed=episodes`);
      return {
        title: show.name,
        subtitle: (show.network || show.webChannel || {}).name,
        cover: show.image?.original,
        url: show.url,
        description: text(show.summary),
        details: details([["premiered", show.premiered], ["status", show.status], ["genres", show.genres.join(", ")]]),
        list: {
          label: "episodes",
          entries: show._embedded.episodes.map((e) => `S${e.season}E${e.number ?? "special"} · ${e.name}`),
        },
      };
    },
  },
  vn: {
    async search(q) {
      const results = await vndb(["search", "=", q], "title, released");
      return results.map((v) => ({ id: v.id, label: `${v.title} (${(v.released || "?").slice(0, 4)})` }));
    },
    async fetch(id) {
      const [vn] = await vndb(["id", "=", id], "title, released, description, image.url, image.sexual, developers.name, length_minutes");
      if (!vn) throw new Fail(404, "visual novel not found");
      return {
        title: vn.title,
        subtitle: vn.developers?.map((d) => d.name).join(", "),
        cover: vn.image && vn.image.sexual < 0.5 ? vn.image.url : "", // public page
        url: `https://vndb.org/${vn.id}`,
        description: text(vn.description),
        details: details([
          ["released", vn.released],
          ["length", vn.length_minutes && `about ${Math.round(vn.length_minutes / 60)} hours`],
        ]),
      };
    },
  },
  game: {
    async search(q, env) {
      if (hasIgdb(env)) {
        const found = await igdb(env, `search "${q.replace(/["\\]/g, " ")}"; fields name, first_release_date, platforms.abbreviation; limit 12;`);
        return found.map((g) => ({
          id: `i${g.id}`,
          label: `${g.name} (${[unixDay(g.first_release_date).slice(0, 4), (g.platforms || []).map((p) => p.abbreviation).filter(Boolean).join(", ")].filter(Boolean).join(" · ")})`,
        }));
      }
      const term = encodeURIComponent(q);
      const [steam, apps] = await Promise.allSettled([
        getJson(`https://store.steampowered.com/api/storesearch/?cc=us&l=en&term=${term}`),
        getJson(`https://itunes.apple.com/search?entity=software&country=jp&limit=6&term=${term}`),
      ]);
      if (steam.status === "rejected" && apps.status === "rejected") throw steam.reason;
      return [
        ...(steam.value?.items || []).map((g) => ({ id: g.id, label: `${g.name} (Steam)` })),
        ...(apps.value?.results || []).map((a) => ({ id: `a${a.trackId}`, label: `${a.trackName} (App Store JP)` })),
      ];
    },
    async fetch(id, env) {
      if (String(id).startsWith("i")) {
        const [game] = await igdb(env, `fields name, summary, url, first_release_date, cover.image_id, genres.name, platforms.name, involved_companies.developer, involved_companies.company.name; where id = ${Number(String(id).slice(1))};`);
        if (!game) throw new Fail(404, "game not found");
        const names = (list) => (list || []).map((x) => x.name).join(", ");
        return {
          title: game.name,
          subtitle: (game.involved_companies || []).filter((c) => c.developer).map((c) => c.company.name).join(", "),
          cover: game.cover ? `https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${game.cover.image_id}.jpg` : "",
          url: game.url,
          description: text(game.summary),
          details: details([["released", unixDay(game.first_release_date)], ["genres", names(game.genres)], ["platforms", names(game.platforms)]]),
        };
      }
      if (String(id).startsWith("a")) {
        const { results } = await getJson(`https://itunes.apple.com/lookup?country=jp&id=${String(id).slice(1)}`);
        const app = results[0];
        if (!app) throw new Fail(404, "game not found");
        return {
          title: app.trackName,
          subtitle: app.sellerName,
          cover: app.artworkUrl512,
          url: app.trackViewUrl,
          description: (app.description || "").slice(0, 600),
          details: details([["released", (app.releaseDate || "").slice(0, 10)], ["genres", (app.genres || []).join(", ")]]),
        };
      }
      const data = await getJson(`https://store.steampowered.com/api/appdetails?l=en&appids=${id}`);
      if (!data[id]?.success) throw new Fail(404, "game not found");
      const game = data[id].data;
      return {
        title: game.name,
        subtitle: game.developers?.join(", "),
        cover: game.header_image,
        url: `https://store.steampowered.com/app/${id}`,
        description: text(game.short_description),
        details: details([["released", game.release_date?.date], ["genres", game.genres?.map((g) => g.description).join(", ")]]),
      };
    },
  },
};

// --- sign in with GitHub ---------------------------------------------------
// Only OWNER_ID gets a session: "<expiry>.<HMAC of expiry>", signed with SESSION_SECRET.
const SITE = "https://wrandi.fans/media.html";
const SESSION_DAYS = 30;

const encode = (s) => new TextEncoder().encode(s);
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sign(value, env) {
  const key = await crypto.subtle.importKey("raw", encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encode(value)));
}

async function isAdmin(request, env) {
  const [expiry, signature] = (request.headers.get("Authorization") || "").replace(/^Bearer /, "").split(".");
  if (!signature || !env.SESSION_SECRET || !(Number(expiry) > Date.now())) return false;
  const expected = encode(await sign(expiry, env));
  const sent = encode(signature);
  return sent.byteLength === expected.byteLength && crypto.subtle.timingSafeEqual(sent, expected);
}

const redirect = (location, cookie) =>
  new Response(null, { status: 302, headers: { Location: location, "Set-Cookie": cookie, "Cache-Control": "no-store" } });

const stateCookie = (value, maxAge) => `state=${value}; Max-Age=${maxAge}; Path=/callback; HttpOnly; Secure; SameSite=Lax`;

function login(env) {
  const state = crypto.randomUUID();
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, state }); // no scopes: identity only
  return redirect(url.href, stateCookie(state, 600));
}

async function callback(request, env) {
  const params = new URL(request.url).searchParams;
  const state = (request.headers.get("Cookie") || "").match(/(?:^|; )state=([^;]+)/)?.[1];
  if (!state || state !== params.get("state")) throw new Fail(400, "login expired, start again from the site");
  const { access_token } = await getJson("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code: params.get("code") }),
  });
  if (!access_token) throw new Fail(401, "GitHub refused the login (check the client secret)");
  const user = await getJson("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${access_token}`, "User-Agent": "media-log" },
  });
  if (String(user.id) !== env.OWNER_ID) throw new Fail(403, "this site only lets its owner log in");
  const expiry = String(Date.now() + SESSION_DAYS * 86400000);
  // after the #, so the session is never sent to the site's server
  return redirect(`${SITE}#session=${expiry}.${await sign(expiry, env)}`, stateCookie("", 0));
}

function need(body, ...names) {
  for (const name of names) {
    if (typeof body[name] !== "string" || !body[name].trim()) throw new Fail(400, `${name} is required`);
  }
}

const addLog = (env, thread, { date, action, episode }) =>
  env.DB.prepare("INSERT INTO logs (thread, date, action, episode) VALUES (?, ?, ?, ?)")
    .bind(thread, date, action, episode || null);

async function route(request, env) {
  const url = new URL(request.url);
  const [resource, id] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const method = request.method;
  const db = env.DB;

  if (method === "GET" && resource === "login") return login(env);
  if (method === "GET" && resource === "callback") return callback(request, env);

  if (method === "GET" && resource === "data") {
    const [items, logs, posts] = await db.batch([
      db.prepare("SELECT * FROM items"),
      db.prepare("SELECT * FROM logs ORDER BY date DESC, id DESC"),
      db.prepare("SELECT * FROM posts ORDER BY date DESC, id DESC"),
    ]);
    return {
      items: items.results.map((i) => ({ id: i.id, type: i.type, ...JSON.parse(i.meta) })),
      logs: logs.results,
      posts: posts.results,
    };
  }

  if (method === "GET" && resource === "images" && id) {
    const object = await env.IMAGES.get(id);
    if (!object) throw new Fail(404, "no such image");
    return new Response(object.body, {
      headers: {
        "Content-Type": object.httpMetadata.contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // everything below changes data or spends requests, so it needs the owner
  if (!(await isAdmin(request, env))) throw new Fail(401, "not logged in");

  if (method === "GET" && resource === "auth") return { ok: true };

  if (method === "GET" && resource === "search") {
    const source = SOURCES[url.searchParams.get("type")];
    const q = url.searchParams.get("q");
    if (!source || !q) throw new Fail(400, "type and q are required");
    return source.search(q, env);
  }

  if (method === "POST" && resource === "images") {
    const type = request.headers.get("Content-Type");
    const extension = IMAGE_TYPES[type];
    if (!extension) throw new Fail(415, "only png, jpeg, gif and webp images");
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE) throw new Fail(413, "image is over 10 MB");
    const key = `${crypto.randomUUID()}.${extension}`;
    await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: type } });
    return { url: `${url.origin}/images/${key}` };
  }

  const body = method === "POST" || method === "PUT" ? await request.json() : {};

  if (resource === "items" && method === "POST") {
    need(body, "type", "date", "action");
    if (!TYPES.includes(body.type)) throw new Fail(400, "unknown type");
    let meta, itemId;
    if (body.sourceId) {
      const sourceId = String(body.sourceId);
      if (!/^((v|a|i|r|al|[a-z]{2}-)?\d+|OL\d+W)$/.test(sourceId)) throw new Fail(400, "bad id");
      meta = await SOURCES[body.type].fetch(sourceId, env);
      itemId = `${body.type}:${sourceId}`;
    } else {
      need(body, "title");
      meta = { title: body.title, subtitle: body.subtitle, cover: body.cover, details: [] };
      itemId = `${body.type}:m${crypto.randomUUID().slice(0, 8)}`;
    }
    await db.batch([
      db.prepare("INSERT OR REPLACE INTO items (id, type, meta) VALUES (?, ?, ?)").bind(itemId, body.type, JSON.stringify(meta)),
      addLog(env, itemId, body),
    ]);
    return { id: itemId };
  }

  if (resource === "items" && method === "DELETE" && id) {
    await db.batch([
      db.prepare("DELETE FROM items WHERE id = ?").bind(id),
      db.prepare("DELETE FROM logs WHERE thread = ?").bind(id),
    ]); // posts are kept: adding the title again brings them back
    return { ok: true };
  }

  if (resource === "logs" && method === "POST") {
    need(body, "thread", "date", "action");
    await addLog(env, body.thread, body).run();
    return { ok: true };
  }

  if (resource === "logs" && method === "DELETE" && id) {
    await db.prepare("DELETE FROM logs WHERE id = ?").bind(id).run();
    return { ok: true };
  }

  if (resource === "posts" && method === "POST") {
    need(body, "thread", "title", "body", "date");
    await db.prepare("INSERT INTO posts (thread, title, body, date) VALUES (?, ?, ?, ?)")
      .bind(body.thread, body.title, body.body, body.date).run();
    return { ok: true };
  }

  if (resource === "posts" && method === "PUT" && id) {
    need(body, "title", "body");
    await db.prepare("UPDATE posts SET title = ?, body = ? WHERE id = ?").bind(body.title, body.body, id).run();
    return { ok: true };
  }

  if (resource === "posts" && method === "DELETE" && id) {
    await db.prepare("DELETE FROM posts WHERE id = ?").bind(id).run();
    return { ok: true };
  }

  throw new Fail(404, "not found");
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = ORIGINS.test(origin)
      ? {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          Vary: "Origin",
        }
      : {};
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    let response;
    try {
      const result = await route(request, env);
      response = result instanceof Response ? result : Response.json(result);
    } catch (error) {
      if (!(error instanceof Fail)) console.error(error);
      response = Response.json({ error: error instanceof Fail ? error.message : "server error" }, { status: error.status || 500 });
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
};
