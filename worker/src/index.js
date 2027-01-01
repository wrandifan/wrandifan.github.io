const ORIGINS = /^(https:\/\/wrandi\.fans|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const IMAGE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const MAX_IMAGE = 10 * 1024 * 1024;
const TYPES = ["album", "show", "vn", "game"];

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

// Each source: search(query) lists matches, fetch(id) returns the full metadata.
const SOURCES = {
  album: {
    async search(q) {
      const data = await getJson(`https://itunes.apple.com/search?entity=album&limit=10&term=${encodeURIComponent(q)}`);
      return data.results.map((a) => ({
        id: a.collectionId,
        label: `${a.collectionName} - ${a.artistName} (${(a.releaseDate || "").slice(0, 4)})`,
      }));
    },
    async fetch(id) {
      const { results } = await getJson(`https://itunes.apple.com/lookup?entity=song&id=${id}`);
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
    async search(q) {
      const data = await getJson(`https://store.steampowered.com/api/storesearch/?cc=us&l=en&term=${encodeURIComponent(q)}`);
      return data.items.map((g) => ({ id: g.id, label: g.name }));
    },
    async fetch(id) {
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

async function isAdmin(request, env) {
  const sent = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!sent || !env.ADMIN_KEY) return false;
  const hash = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [a, b] = await Promise.all([hash(sent), hash(env.ADMIN_KEY)]);
  return crypto.subtle.timingSafeEqual(a, b);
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

  // everything below changes data or spends requests, so it needs the key
  if (!(await isAdmin(request, env))) throw new Fail(401, "wrong or missing key");

  if (method === "GET" && resource === "auth") return { ok: true };

  if (method === "GET" && resource === "search") {
    const source = SOURCES[url.searchParams.get("type")];
    const q = url.searchParams.get("q");
    if (!source || !q) throw new Fail(400, "type and q are required");
    return source.search(q);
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
      if (!/^v?\d+$/.test(sourceId)) throw new Fail(400, "bad id");
      meta = await SOURCES[body.type].fetch(sourceId);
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
