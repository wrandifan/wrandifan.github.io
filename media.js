import { $, el, api, key, renderBody } from "./common.js";
import { toggleLogin, editPost, deleteButton, logForm, subthreadForm, volumeForm, addForm } from "./editor.js";

const USER_ID = 283170; // anilist.co/user/wrandifan
const section = document.body.dataset.page; // home, log or blog
const params = new URLSearchParams(location.search);
const thread = params.get("t"); // e.g. anilist:8915 or album:1440857781
const episode = params.get("ep");
const anilistId = thread?.startsWith("anilist:") ? Number(thread.split(":")[1]) : undefined;
const SHOWN = /watched|read|completed|rewatched/i; // leaves out planning, paused and dropped
const NAMED = ["game", "vn", "book"]; // their subthreads have names instead of episode numbers
// Manga and light novels split into volumes, their threads named "volume 3". A book added from RanobeDB
// knows each volume's title; AniList only knows how many you've read.
const VOLUME = /^volume (\d+)$/;
const listed = (t) => (t.list?.label === "volumes" ? t.list.entries : []);
const threadName = (t, ep) => {
  const volume = ep.match(VOLUME);
  if (volume) return listed(t)[volume[1] - 1] || ep;
  return NAMED.includes(t.type) ? ep : `episode ${ep}`;
};
const LABELS = { anilist: "anime / manga", album: "album", show: "show", vn: "visual novel", game: "game", book: "book" };

const QUERY = `
query ($userId: Int, $mediaId: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    activities(userId: $userId, mediaId: $mediaId, type: MEDIA_LIST, sort: ID_DESC) {
      ... on ListActivity {
        createdAt status progress
        media { id type isAdult episodes description(asHtml: false) title { userPreferred } coverImage { large } }
      }
    }
  }
}`;

const titles = new Map(); // thread key -> { title, cover, logs, ... }
let posts = [];
let page = 1;

const day = (seconds) => new Date(seconds * 1000).toLocaleDateString("en-CA");
const href = (id, ep) => `${id.startsWith("blog:") ? "blog" : "media"}.html?t=${id}${ep ? `&ep=${encodeURIComponent(ep)}` : ""}`;

// AniList progress is "6" or "3 - 5". Finishing a show logs "completed" instead of its last episode.
function episodesOf({ status, progress, media }) {
  if (media.type !== "ANIME" || media.episodes === 1) return [];
  if (/completed/i.test(status)) return media.episodes ? [String(media.episodes)] : [];
  if (!progress) return [];
  const [from, to = from] = progress.split("-").map((n) => Number(n.trim()));
  return Array.from({ length: to - from + 1 }, (_, i) => String(to - i));
}

async function loadAniList() {
  const response = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { userId: USER_ID, mediaId: anilistId, page } }),
  });
  if (!response.ok) throw new Error(`AniList returned ${response.status}`);
  const { data } = await response.json();

  for (const activity of data.Page.activities) {
    const { media, status, progress, createdAt } = activity;
    if (!media || media.isAdult || !SHOWN.test(status) || /plans/i.test(status)) continue;
    const id = `anilist:${media.id}`;
    if (!titles.has(id)) {
      titles.set(id, {
        id,
        type: "anilist",
        title: media.title.userPreferred,
        cover: media.coverImage.large,
        url: `https://anilist.co/${media.type.toLowerCase()}/${media.id}`,
        description: (media.description || "").replace(/<[^>]*>/g, ""),
        logs: [],
      });
    }
    titles.get(id).logs.push({
      date: day(createdAt),
      action: progress ? `${status} ${progress}` : status,
      episodes: episodesOf(activity),
    });
  }
  page += 1;
  return data.Page.pageInfo.hasNextPage;
}

async function loadOwn() {
  const data = await api("/data");
  posts = data.posts;
  for (const item of data.items) {
    const logs = data.logs
      .filter((log) => log.thread === item.id)
      .map((log) => ({ ...log, episodes: log.episode ? [log.episode] : [] }));
    titles.set(item.id, { ...item, logs });
  }
}

const logList = (logs, removable, titleId) =>
  el("ul", { className: "log" }, ...logs.map((log) => {
    const label = `${log.date} · ${log.action}${log.episode ? ` ${log.episode}` : ""}`;
    const ep = log.episodes?.[0];
    return el("li", {},
      ep ? el("a", { href: href(titleId, ep), textContent: label }) : label,
      removable && log.id && deleteButton("remove entry", `/logs/${log.id}`));
  }));

function logCards() {
  const latest = (t) => t.logs[0]?.date || "";
  return [...titles.values()]
    .filter((t) => t.logs.length)
    .sort((a, b) => latest(b).localeCompare(latest(a)))
    .map((t) => {
      const post = posts.find((p) => p.thread === t.id || p.thread.startsWith(`${t.id}:ep:`));
      const words = post?.body.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
      return el("article", { className: "thread" },
        el("div", { className: "date", textContent: `${latest(t)} · ${LABELS[t.type]}` }),
        el("h2", {}, el("a", { href: href(t.id), textContent: t.title })),
        el("div", { className: "body" },
          t.cover && el("img", { src: t.cover, alt: "" }),
          el("div", {},
            post && el("p", {}, `${words.slice(0, 200)}${words.length > 200 ? "..." : ""} `,
              el("a", { href: href(t.id, post.thread.split(":ep:")[1]), textContent: "show more" })),
            logList(t.logs.slice(0, 3), false, t.id))));
    });
}

// Blog posts are the ones that belong to no title: their thread is "blog:<time>".
function blogCards() {
  return posts.filter((p) => p.thread.startsWith("blog:")).sort((a, b) => b.id - a.id).map((post) => {
    const words = post.body.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
    return el("article", { className: "thread" },
      el("div", { className: "date", textContent: post.date }),
      el("h2", {}, el("a", { href: href(post.thread), textContent: post.title })),
      el("p", {}, `${words.slice(0, 200)}${words.length > 200 ? "..." : ""} `,
        el("a", { href: href(post.thread), textContent: "show more" })));
  });
}

function showCards(cards) {
  $("threads").replaceChildren(...cards);
  $("status").textContent = cards.length ? "" : "nothing here yet";
}

function renderBlog() {
  if (!thread) {
    showCards(blogCards());
    return;
  }
  const post = posts.find((p) => p.thread === thread);
  $("status").textContent = post ? "" : "nothing here yet";
  const all = posts.filter((p) => p.thread.startsWith("blog:")).sort((a, b) => a.id - b.id);
  const back = el("a", { href: "blog.html", textContent: "← all posts" });
  $("page").replaceChildren(post ? article(post, { kicker: [back], siblings: all }) : el("p", {}, back));
}

// Home: the newest of each, under its own heading.
function renderHome() {
  const blog = blogCards().slice(0, 3);
  const log = logCards().slice(0, 5);
  $("threads").replaceChildren(
    ...(blog.length ? [el("h3", { textContent: "latest from the blog" }), ...blog] : []),
    ...(log.length ? [el("h3", { textContent: "latest from the log" }), ...log] : []));
  $("status").textContent = blog.length || log.length ? "" : "nothing here yet";
}

const longDate = (date) => new Date(`${date}T00:00`).toLocaleDateString("en-US", { dateStyle: "long" });
const postHref = (post) => {
  const [id, ep] = post.thread.split(":ep:");
  return post.thread.startsWith("blog:") ? href(post.thread) : `${href(id, ep)}&post=${post.id}`;
};
const plain = (body) => body.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/^(##|>) ?/gm, "").trim();

function writeButton(threadKey, label = "write a post") {
  if (!key.get()) return null;
  const box = el("div");
  const button = el("button", { textContent: label });
  button.onclick = () => editPost(box, threadKey);
  box.append(button);
  return box;
}

// The posts of a thread as headlines; each opens as its own article.
function writing(threadKey) {
  return el("section", {}, ...[writeButton(threadKey), ...posts.filter((p) => p.thread === threadKey).map((post) => {
    const words = plain(post.body);
    return el("article", { className: "thread" },
      el("h2", {}, el("a", { href: postHref(post), textContent: post.title })),
      el("div", { className: "date", textContent: longDate(post.date) }),
      el("p", {}, `${words.slice(0, 240)}${words.length > 240 ? "..." : ""} `,
        el("a", { href: postHref(post), textContent: "read more" })));
  })].filter(Boolean));
}

// A single published post: headline, byline, header image, text, and its neighbours.
function article(post, { kicker, cover, watched, siblings }) {
  document.body.classList.add("reading");
  document.title = `${post.title} - wrandifan`;
  const at = siblings.findIndex((p) => p.id === post.id);
  const link = (p, label) => (p ? el("a", { href: postHref(p) }, el("small", { textContent: label }), p.title) : el("span"));
  const box = el("article", { className: "article" });
  box.append(...[
    el("p", { className: "kicker" }, ...kicker),
    el("h1", { textContent: post.title }),
    el("p", { className: "byline", textContent: ["by wrandifan", longDate(post.date), watched].filter(Boolean).join(" · ") }),
    cover && !post.body.trim().startsWith("![") && el("img", { src: cover, alt: "", className: "hero" }),
    el("div", { className: "prose" }, ...renderBody(post.body)),
    el("nav", { className: "neighbours" }, link(siblings[at - 1], "← previous"), link(siblings[at + 1], "next →")),
  ].filter(Boolean));
  if (key.get()) {
    const edit = el("button", { textContent: "edit" });
    edit.onclick = () => editPost(box, post.thread, post);
    box.append(el("div", { className: "owner" }, edit, deleteButton("delete post", `/posts/${post.id}`, () => {
      location.href = post.thread.startsWith("blog:") ? "blog.html" : href(...post.thread.split(":ep:"));
    })));
  }
  return box;
}

// Posts about one title, oldest first, so "next" reads forward through the episodes.
const seriesOf = (id) => posts
  .filter((p) => p.thread === id || p.thread.startsWith(`${id}:ep:`))
  .sort((a, b) => a.thread.localeCompare(b.thread, undefined, { numeric: true }) || a.id - b.id);

// Subthreads: everything you've logged or written about under a title, nested by the parts of its path.
const SEP = " > ";
const under = (path, parent) => !parent || path === parent || path.startsWith(parent + SEP);

function paths(t) {
  const seen = new Map(); // full path -> date last logged
  for (const log of t.logs) for (const ep of log.episodes) if (!seen.has(ep)) seen.set(ep, log.date);
  for (const p of posts) {
    const [id, ep] = p.thread.split(":ep:");
    if (id === t.id && ep && !seen.has(ep)) seen.set(ep, p.date);
  }
  // every volume gets a thread, logged or not
  const volumes = t.volumes || listed(t).length;
  for (let i = 1; i <= volumes; i++) if (!seen.has(`volume ${i}`)) seen.set(`volume ${i}`, "");
  return seen;
}

function tree(t, parent, seen = paths(t)) {
  const depth = parent ? parent.split(SEP).length : 0;
  const children = [...new Set([...seen.keys()]
    .filter((path) => path !== parent && under(path, parent))
    .map((path) => path.split(SEP).slice(0, depth + 1).join(SEP)))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!children.length) return null;
  return el("ul", { className: depth ? "tree" : "log tree" }, ...children.map((path) => {
    const latest = [...seen].filter(([p]) => under(p, path)).map(([, date]) => date).sort().pop();
    const count = posts.filter((p) => p.thread.startsWith(`${t.id}:ep:`) && under(p.thread.split(":ep:")[1], path)).length;
    return el("li", {},
      el("a", { href: href(t.id, path), textContent: threadName(t, path.split(SEP).pop()) }),
      [latest, count && `${count} post${count > 1 ? "s" : ""}`].filter(Boolean).map((text) => ` · ${text}`).join(""),
      tree(t, path, seen));
  }));
}

function subthreads(t, parent) {
  const list = tree(t, parent);
  const volumes = !parent && [...paths(t).keys()].some((path) => VOLUME.test(path));
  const heading = volumes ? "volumes" : NAMED.includes(t.type) ? "stories & events" : "episode threads";
  return list && el("section", {}, el("h3", { textContent: heading }), list);
}

// home title > character > ... for the page you're on
function trail(t, path) {
  const parts = path.split(SEP).slice(0, -1);
  return el("p", {}, el("a", { href: href(t.id), textContent: t.title }),
    ...parts.flatMap((part, i) => [" / ", el("a", { href: href(t.id, parts.slice(0, i + 1).join(SEP)), textContent: threadName(t, part) })]));
}

function renderTitle() {
  const t = titles.get(thread);
  $("status").textContent = t ? "" : "nothing here yet";
  if (!t) return;
  document.title = `${t.title} - media log`;
  const cover = t.cover && el("img", { src: t.cover, alt: "", className: "cover" });

  // one post (or the one asked for) shows as an article, with the log tucked underneath
  const here = posts.filter((p) => p.thread === (episode ? `${t.id}:ep:${episode}` : t.id));
  const chosen = here.find((p) => p.id === Number(params.get("post"))) || (episode && here.length === 1 ? here[0] : null);
  if (chosen) {
    const logs = episode ? t.logs.filter((log) => log.episodes.some((ep) => under(ep, episode))) : t.logs;
    const name = episode ? `${t.title} · ${threadName(t, episode.split(SEP).pop())}` : t.title;
    $("page").replaceChildren(...[
      article(chosen, {
        kicker: [el("a", { href: href(t.id), textContent: name })],
        cover: t.cover,
        watched: logs[0] && `${logs[0].action.split(" ")[0]} ${longDate(logs[0].date)}`,
        siblings: seriesOf(t.id),
      }),
      writeButton(chosen.thread, "write another post"),
      episode && subthreads(t, episode),
      episode && key.get() && NAMED.includes(t.type) && subthreadForm(t, episode),
    ].filter(Boolean));
    return;
  }

  if (episode) {
    $("page").replaceChildren(...[
      trail(t, episode),
      el("h2", { textContent: threadName(t, episode.split(SEP).pop()) }),
      logList(t.logs.filter((log) => log.episodes.some((ep) => under(ep, episode))), false, t.id),
      writing(`${t.id}:ep:${episode}`),
      subthreads(t, episode),
      key.get() && NAMED.includes(t.type) && subthreadForm(t, episode),
    ].filter(Boolean));
    return;
  }

  const admin = key.get() && t.type !== "anilist";
  // a show's episode catalogue lives in the log form; volumes are listed as threads above
  const list = t.list && !["episodes", "volumes"].includes(t.list.label) && el("section", {},
    el("h3", { textContent: t.list.label }),
    el("ol", {}, ...t.list.entries.map((entry) => el("li", { textContent: entry }))));

  $("page").replaceChildren(...[
    t.kind === "anime" && t.year && el("p", { className: "season", textContent: [t.year, t.season].filter(Boolean).join(" · ") }),
    el("h2", { textContent: t.title }),
    el("div", { className: "body info" },
      cover,
      el("div", {},
        t.subtitle && el("p", { textContent: t.subtitle }),
        ...(t.credits || []).map(([label, value]) => el("p", { className: "credit" }, el("small", { textContent: label }), value)),
        ...[["released", releasedOn(t)], ["completed", completedOn(t)]]
          .filter(([, value]) => value)
          .map(([label, value]) => el("p", { className: "date", textContent: `${label}: ${value}` })),
        ...(t.details || []).filter(([label]) => label !== "released").map(([label, value]) => el("p", { className: "date", textContent: `${label}: ${value}` })),
        t.url && el("a", { href: t.url, textContent: "source" }))),
    t.kind !== "anime" && t.description && el("p", { textContent: t.description }),
    writing(t.id),
    subthreads(t),
    key.get() && NAMED.includes(t.type) && subthreadForm(t),
    key.get() && t.type === "anilist" && ["manga", "book"].includes(t.kind) && volumeForm(t),
    list,
    el("h3", { textContent: "log" }),
    logList(t.logs, admin, t.id),
    admin && logForm(t),
    admin && deleteButton("remove this title", `/items/${t.id}`, () => { location.href = "media.html"; }),
  ].filter(Boolean)); // replaceChildren would print "undefined" or "false"
}

// The index covers your whole AniList list, not just the recent activity on the front page.
const LIST_QUERY = `
fragment entries on MediaListCollection {
  lists { entries { status progress completedAt { year month day } media { id type format isAdult season seasonYear startDate { year month day } title { userPreferred } } } }
}
query ($userId: Int) {
  anime: MediaListCollection(userId: $userId, type: ANIME) { ...entries }
  manga: MediaListCollection(userId: $userId, type: MANGA) { ...entries }
}`;

const kindOf = (media) => (media.type === "ANIME" ? "anime" : media.format === "NOVEL" ? "book" : "manga");

const MEDIA_QUERY = `
query ($id: Int, $userId: Int) {
  Page(perPage: 1) { mediaList(userId: $userId, mediaId: $id) { status progressVolumes } }
  Media(id: $id) {
    id type format isAdult volumes season seasonYear startDate { year month day } description(asHtml: false) title { userPreferred } coverImage { large }
    studios(isMain: true) { nodes { name } }
    staff(sort: [RELEVANCE, ID], perPage: 25) { edges { role node { name { full } } } }
  }
}`;

// the people worth naming on a title's page, in this order
const MAIN_ROLES = ["Original Creator", "Original Story", "Story & Art", "Story", "Art", "Director", "Series Composition", "Character Design", "Music"];

function about(media) {
  const staff = MAIN_ROLES.map((role) => [
    role.toLowerCase(),
    media.staff.edges.filter((e) => e.role === role).map((e) => e.node.name.full).join(", "),
  ]);
  return {
    kind: kindOf(media),
    year: media.seasonYear || media.startDate?.year,
    season: media.season?.toLowerCase(),
    released: fuzzy(media.startDate),
    credits: [["studio", media.studios.nodes.map((n) => n.name).join(", ")], ...staff].filter(([, value]) => value),
  };
}

async function anilist(query, variables) {
  const response = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`AniList returned ${response.status}`);
  return (await response.json()).data;
}

// how many volumes you've read; AniList's activity feed only records chapters, so this comes from your list
function volumesRead(media, entry) {
  if (media.type !== "MANGA" || !entry) return 0;
  return (entry.status === "COMPLETED" && media.volumes) || entry.progressVolumes || 0;
}

// AniList dates can be partial: 2020, 2020-04 or 2020-04-01
const fuzzy = (date) =>
  [date?.year, date?.month, date?.day].reduce((out, part, i) => (part && out.length === i ? [...out, String(part).padStart(2, "0")] : out), []).join("-");

// release and completion dates, wherever they are kept for this kind of title
const releasedOn = (t) => t.released || (t.details || []).find(([label]) => label === "released" || label === "premiered")?.[1] || "";
// a finished-sounding log entry for the whole title; logs are newest first
const completedOn = (t) =>
  t.completed || t.logs.find((log) => !log.episodes?.length && /completed|finished|cleared|listened|watched|\bread\b/i.test(log.action) && !/episode/i.test(log.action))?.date || "";

function titleFrom(media) {
  return {
    id: `anilist:${media.id}`,
    type: "anilist",
    title: media.title.userPreferred,
    cover: media.coverImage?.large,
    released: fuzzy(media.startDate),
    url: `https://anilist.co/${media.type.toLowerCase()}/${media.id}`,
    description: (media.description || "").replace(/<[^>]*>/g, ""),
    logs: [],
  };
}

async function loadIndex() {
  const { anime, manga } = await anilist(LIST_QUERY, { userId: USER_ID });
  for (const entry of [anime, manga].flatMap((c) => c.lists).flatMap((l) => l.entries)) {
    const { media, status, progress, completedAt } = entry;
    if (media.isAdult || status === "PLANNING" || (status !== "COMPLETED" && !progress)) continue;
    const id = `anilist:${media.id}`;
    if (!titles.has(id)) titles.set(id, titleFrom(media));
    Object.assign(titles.get(id), {
      kind: kindOf(media),
      year: media.seasonYear || media.startDate?.year,
      season: media.season?.toLowerCase(),
      released: fuzzy(media.startDate),
      completed: fuzzy(completedAt),
    });
    // tells an anime apart from the manga or novel with the same name
    titles.get(id).subtitle = (media.format || media.type).toLowerCase().replace(/_/g, " ");
  }
}

// The index is a tree: media > kind > year (> season, for anime) > title. Games are one flat list.
const KINDS = { game: "games", album: "music", anime: "anime", manga: "manga", book: "books & novels", show: "shows", vn: "visual novels" };
const SEASONS = ["winter", "spring", "summer", "fall"];

// release year: AniList gives it directly, added titles have it among their details
const yearOf = (t) =>
  t.year || (t.details || []).find(([label]) => label === "released" || label === "premiered")?.[1].match(/\d{4}/)?.[0] || "unknown year";

function levels(t) {
  const kind = t.kind || t.type;
  if (kind === "game") return [KINDS.game];
  const path = [KINDS[kind], String(yearOf(t))];
  if (kind === "anime") path.push(t.season || "no season");
  return path;
}

// newest year first, seasons in calendar order, kinds in the order listed above
function order(a, b) {
  for (const list of [Object.values(KINDS), SEASONS]) {
    if (list.includes(a) || list.includes(b)) return (list.indexOf(a) + 1 || 99) - (list.indexOf(b) + 1 || 99);
  }
  return b.localeCompare(a, undefined, { numeric: true });
}

// newest first for dates (titles without one go last), A to Z for titles
const SORTS = {
  "date completed": (a, b) => completedOn(b).localeCompare(completedOn(a)) || a.title.localeCompare(b.title),
  "release date": (a, b) => releasedOn(b).localeCompare(releasedOn(a)) || a.title.localeCompare(b.title),
  "title": (a, b) => a.title.localeCompare(b.title),
};
const hasPost = (t) => posts.some((p) => p.thread === t.id || p.thread.startsWith(`${t.id}:ep:`));
const STATUSES = {
  "any status": () => true,
  "completed": (t) => Boolean(completedOn(t)),
  "not completed": (t) => !completedOn(t),
  "has a post": hasPost,
};

function sorted(rows, sort, reversed) {
  const date = { "date completed": completedOn, "release date": releasedOn }[sort];
  const out = [...rows].sort(SORTS[sort]);
  if (!reversed) return out;
  const dated = date ? out.filter(date) : out;
  return [...dated.reverse(), ...(date ? out.filter((t) => !date(t)) : [])];
}

const indexTable = (rows, sort, reversed) =>
  el("table", { className: "index" },
    el("tr", {}, ...["title", "released", "completed"].map((label) => el("th", { textContent: label }))),
    ...sorted(rows, sort, reversed).map((t) =>
      el("tr", { onclick: (event) => { if (!event.target.closest("a")) location.href = href(t.id); } },
        el("td", {}, el("a", { href: href(t.id), textContent: t.title }), t.subtitle ? el("small", { textContent: t.subtitle }) : ""),
        el("td", { textContent: releasedOn(t) || "—" }),
        el("td", { textContent: completedOn(t) || "—" }))));

// Only what's finished, latest on top, divided by the year you finished it in.
function renderCompleted() {
  const done = sorted([...titles.values()].filter(completedOn), "date completed");
  const years = new Map();
  for (const t of done) {
    const year = completedOn(t).slice(0, 4);
    years.set(year, [...(years.get(year) || []), t]);
  }
  $("status").textContent = done.length ? "" : "nothing here yet";
  $("page").replaceChildren(...[...years].flatMap(([year, rows]) => [
    el("h3", { className: "divider" }, year, el("small", { textContent: `${rows.length}` })),
    indexTable(rows, "date completed", false),
  ]));
}

// Everything under one kind: a block per year (the newest starts open), seasons as headings inside.
function shelf(kind, found, searching, open, sort, reversed) {
  const group = (list, depth) => {
    const groups = new Map();
    for (const t of list) {
      const name = levels(t)[depth] ?? "";
      groups.set(name, [...(groups.get(name) || []), t]);
    }
    const names = [...groups.keys()].sort(order);
    // oldest first turns the years and seasons round too
    if (reversed && sort !== "title") names.reverse();
    return names.map((name) => [name, groups.get(name)]);
  };
  if (kind === KINDS.game || kind === "all") return [indexTable(found, sort, reversed)];
  return group(found, 1).map(([year, inYear], i) => {
    const id = `${kind}/${year}`;
    if (i === 0 && !open.has(`seen ${kind}`)) open.add(id).add(`seen ${kind}`);
    const block = el("details", { className: "year", open: searching || open.has(id) },
      el("summary", {}, year, el("small", { textContent: `${inYear.length}` })),
      ...group(inYear, 2).flatMap(([season, rows]) => [season && el("h4", { textContent: season }), indexTable(rows, sort, reversed)].filter(Boolean)));
    block.querySelector("summary").onclick = () => (block.open ? open.delete(id) : open.add(id));
    return block;
  });
}

// Matches titles, artists, track names and anything you've written.
function searchText(t) {
  const written = posts
    .filter((p) => p.thread === t.id || p.thread.startsWith(`${t.id}:ep:`))
    .map((p) => `${p.title} ${p.body.replace(/\]\([^)]*\)/g, "]")}`);
  return [t.title, t.subtitle, ...(t.list?.entries || []), ...t.logs.flatMap((log) => log.episodes), ...written].join("\n").toLowerCase();
}

function renderIndex() {
  const all = [...titles.values()].sort((a, b) => a.title.localeCompare(b.title));
  const search = el("input", { type: "search", placeholder: "search titles, tracks, posts...", value: params.get("q") || "" });
  search.className = "search";
  const results = el("div");
  const text = new Map(all.map((t) => [t, searchText(t)]));
  // which years are unfolded, kept so that coming back finds the list as you left it
  const open = new Set(JSON.parse(sessionStorage.getItem("open") || "[]"));
  addEventListener("pagehide", () => sessionStorage.setItem("open", JSON.stringify([...open])));
  const chips = el("div", { className: "chips" });
  // tab and filters live in the address, so a filtered view can be bookmarked or shared
  let chosen = params.get("kind") || "all";
  const select = (name, values) => {
    const node = el("select", { ariaLabel: name }, ...values.map((value) => el("option", { value, textContent: value })));
    node.value = values.includes(params.get(name)) ? params.get(name) : values[0];
    node.onchange = () => show();
    return node;
  };
  const years = [...new Set(all.map((t) => String(yearOf(t))))].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const filters = {
    year: select("year", ["any year", ...years]),
    season: select("season", ["any season", ...SEASONS]),
    status: select("status", Object.keys(STATUSES)),
    sort: select("sort", Object.keys(SORTS)),
    order: select("order", ["newest first", "oldest first"]),
  };
  const clear = el("button", { type: "button", textContent: "clear" });
  // logged in: add what isn't listed, without leaving the index
  const adder = key.get() ? addForm() : null;
  if (adder) adder.querySelector("summary").textContent = "add something that isn't listed";
  const onAniList = el("p");
  const TYPE_OF = { [KINDS.game]: "game", [KINDS.album]: "album", [KINDS.book]: "book", [KINDS.show]: "show", [KINDS.vn]: "vn" };

  const show = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const { year, season, status, sort, order: direction } = Object.fromEntries(Object.entries(filters).map(([name, node]) => [name, node.value]));
    const matching = all.filter((t) =>
      words.every((word) => text.get(t).includes(word)) &&
      (year === "any year" || String(yearOf(t)) === year) &&
      (season === "any season" || t.season === season) &&
      STATUSES[status](t));
    const reversed = direction === "oldest first";
    // the same two choices read as A to Z and Z to A when sorting by title
    const [first, second] = filters.order.options;
    first.textContent = sort === "title" ? "A to Z" : "newest first";
    second.textContent = sort === "title" ? "Z to A" : "oldest first";
    const of = (kind) => (kind === "all" ? matching : matching.filter((t) => levels(t)[0] === kind));
    chips.replaceChildren(...["all", ...Object.values(KINDS)].map((kind) => {
      const chip = el("button", { type: "button", className: kind === chosen ? "chip on" : "chip" }, kind, el("small", { textContent: `${of(kind).length}` }));
      chip.onclick = () => { chosen = kind; show(); };
      return chip;
    }));
    const found = of(chosen);
    const narrowed = words.length > 0 || year !== "any year" || season !== "any season" || status !== "any status";
    results.replaceChildren(...(found.length ? shelf(chosen, found, narrowed, open, sort, reversed) : []));
    $("status").textContent = found.length ? "" : "no matches";

    // anime and manga come from your AniList list, so those are added over there
    const fromAniList = chosen === KINDS.anime || chosen === KINDS.manga;
    if (adder) {
      adder.hidden = fromAniList;
      adder.fill(TYPE_OF[chosen], search.value);
      onAniList.replaceChildren(...(fromAniList
        ? [el("a", { href: `https://anilist.co/search/${chosen}?search=${encodeURIComponent(search.value)}`, target: "_blank", rel: "noopener", textContent: `find ${search.value ? `"${search.value}"` : "it"} on AniList to add it` })]
        : []));
    }

    const address = new URLSearchParams({ view: "index" });
    if (chosen !== "all") address.set("kind", chosen);
    if (search.value) address.set("q", search.value);
    for (const [name, node] of Object.entries(filters)) if (node.selectedIndex) address.set(name, node.value);
    history.replaceState(null, "", `?${address}`);
  };
  clear.onclick = () => {
    search.value = "";
    for (const node of Object.values(filters)) node.selectedIndex = 0;
    show();
  };
  search.oninput = show;
  $("page").replaceChildren(chips, search, el("div", { className: "filters" }, ...Object.values(filters), clear), ...[adder, adder && onAniList].filter(Boolean), results);
  show();
}

const view = params.get("view");
function render() {
  if (section === "blog") renderBlog();
  else if (section === "home") renderHome();
  else if (view === "index") renderIndex();
  else if (view === "completed") renderCompleted();
  else if (thread) renderTitle();
  else showCards(logCards());
}

// "← back" returns to wherever you came from on this site; arriving from elsewhere, it goes to the list.
function backLink() {
  const link = el("a", { href: section === "blog" ? "blog.html" : "media.html", textContent: "← back", className: "back" });
  link.onclick = (event) => {
    if (!document.referrer.startsWith(`${location.origin}/`) || history.length < 2) return;
    event.preventDefault();
    history.back();
  };
  return link;
}

// The pages fill in after loading, too late for the browser to restore your place by itself.
const place = () => `scroll:${location.pathname}${location.search}`;
history.scrollRestoration = "manual";
addEventListener("pagehide", () => sessionStorage.setItem(place(), scrollY));
function restoreScroll() {
  const how = performance.getEntriesByType("navigation")[0]?.type;
  if (how === "back_forward" || how === "reload") scrollTo(0, Number(sessionStorage.getItem(place())) || 0);
}

// marks which of the log's views you're on
for (const link of document.querySelectorAll(".views a")) {
  if (!thread && new URL(link.href).searchParams.get("view") === params.get("view")) link.setAttribute("aria-current", "page");
}

// GitHub sends you back with the session after the #. A session that has expired is dropped.
async function restoreSession() {
  const session = new URLSearchParams(location.hash.slice(1)).get("session");
  if (session) {
    key.set(session);
    history.replaceState(null, "", location.pathname + location.search);
    // back to the page you were on when you clicked "log in"
    const back = sessionStorage.getItem("back");
    sessionStorage.removeItem("back");
    if (back && back !== location.href) location.replace(back);
  }
  if (!key.get()) return;
  try {
    await api("/auth");
  } catch (error) {
    if (error.status === 401) key.clear();
  }
}

async function start() {
  await restoreSession();
  $("login").textContent = key.get() ? "log out" : "log in";
  $("login").onclick = (event) => { event.preventDefault(); toggleLogin(); };
  if (key.get() && section === "log" && !thread && !view) $("tools").append(addForm());
  if (key.get() && section === "blog" && !thread) {
    const write = el("button", { textContent: "write a post" });
    write.onclick = () => editPost($("tools"), `blog:${Date.now()}`);
    $("tools").append(write);
  }

  const problems = [];
  try {
    await loadOwn();
  } catch (error) {
    console.error(error);
    problems.push("couldn't load posts and added titles");
  }
  let more = false;
  if (view === "index" || view === "completed") {
    try {
      await loadIndex();
    } catch (error) {
      console.error(error);
      problems.push("couldn't reach AniList");
    }
  } else if (section !== "blog" && (!thread || anilistId)) {
    try {
      more = await loadAniList();
      // a title's own page needs its whole history for the episode list
      while (more && anilistId && page <= 10) more = await loadAniList();
      if (anilistId) {
        const { Media, Page } = await anilist(MEDIA_QUERY, { id: anilistId, userId: USER_ID });
        if (!Media.isAdult) {
          if (!titles.has(thread)) titles.set(thread, titleFrom(Media));
          Object.assign(titles.get(thread), about(Media), { volumes: volumesRead(Media, Page.mediaList[0]) });
        }
      }
    } catch (error) {
      console.error(error);
      problems.push("couldn't reach AniList");
    }
  }
  render();
  if (thread) $("page").prepend(backLink());
  if (problems.length) $("status").textContent = problems.join(" · ");
  $("more").hidden = !more || Boolean(thread) || Boolean(view) || section !== "log";
  restoreScroll();
  $("more").onclick = async () => {
    $("more").disabled = true;
    try {
      $("more").hidden = !(await loadAniList());
      render();
    } catch (error) {
      $("status").textContent = "couldn't reach AniList, try again in a minute";
    }
    $("more").disabled = false;
  };
}

start();
