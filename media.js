import { $, el, api, key, renderBody } from "./common.js";
import { toggleLogin, editPost, deleteButton, logForm, subthreadForm, addForm } from "./editor.js";

const USER_ID = 283170; // anilist.co/user/wrandifan
const section = document.body.dataset.page; // home, log or blog
const params = new URLSearchParams(location.search);
const thread = params.get("t"); // e.g. anilist:8915 or album:1440857781
const episode = params.get("ep");
const anilistId = thread?.startsWith("anilist:") ? Number(thread.split(":")[1]) : undefined;
const SHOWN = /watched|read|completed|rewatched/i; // leaves out planning, paused and dropped
const NAMED = ["game", "vn"]; // their subthreads have names instead of episode numbers
const threadName = (t, ep) => (NAMED.includes(t.type) ? ep : `episode ${ep}`);
const LABELS = { anilist: "anime / manga", album: "album", show: "show", vn: "visual novel", game: "game" };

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

const logList = (logs, removable) =>
  el("ul", { className: "log" }, ...logs.map((log) =>
    el("li", {},
      `${log.date} · ${log.action}${log.episode ? ` ${log.episode}` : ""}`,
      removable && log.id && deleteButton("remove entry", `/logs/${log.id}`))));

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
            logList(t.logs.slice(0, 3)))));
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
  const box = writing(thread);
  if (post) box.querySelector(":scope > div")?.remove(); // one post per page: no "write a post" here
  $("page").replaceChildren(el("p", {}, el("a", { href: "blog.html", textContent: "← all posts" })), box);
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

function writing(key_) {
  const section = el("section");
  for (const post of posts.filter((p) => p.thread === key_)) {
    const box = el("article", { className: "thread" },
      el("h3", { textContent: post.title }),
      el("div", { className: "date", textContent: post.date }),
      ...renderBody(post.body));
    if (key.get()) {
      const edit = el("button", { textContent: "edit" });
      edit.onclick = () => editPost(box, key_, post);
      box.append(edit, deleteButton("delete post", `/posts/${post.id}`));
    }
    section.append(box);
  }
  if (key.get()) {
    const box = el("div");
    const write = el("button", { textContent: "write a post" });
    write.onclick = () => editPost(box, key_);
    box.append(write);
    section.prepend(box);
  }
  return section;
}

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
      ` · ${latest}${count ? ` · ${count} post${count > 1 ? "s" : ""}` : ""}`,
      tree(t, path, seen));
  }));
}

function subthreads(t, parent) {
  const list = tree(t, parent);
  return list && el("section", {},
    el("h3", { textContent: NAMED.includes(t.type) ? "stories & events" : "episode threads" }), list);
}

// home title > character > ... for the page you're on
function trail(t, path) {
  const parts = path.split(SEP).slice(0, -1);
  return el("p", {}, el("a", { href: href(t.id), textContent: `← ${t.title}` }),
    ...parts.flatMap((part, i) => [" / ", el("a", { href: href(t.id, parts.slice(0, i + 1).join(SEP)), textContent: threadName(t, part) })]));
}

function renderTitle() {
  const t = titles.get(thread);
  $("status").textContent = t ? "" : "nothing here yet";
  if (!t) return;
  document.title = `${t.title} - media log`;
  const cover = t.cover && el("img", { src: t.cover, alt: "", className: "cover" });

  if (episode) {
    $("page").replaceChildren(...[
      trail(t, episode),
      el("h2", { textContent: threadName(t, episode.split(SEP).pop()) }),
      logList(t.logs.filter((log) => log.episodes.some((ep) => under(ep, episode)))),
      writing(`${t.id}:ep:${episode}`),
      subthreads(t, episode),
      key.get() && NAMED.includes(t.type) && subthreadForm(t, episode),
    ].filter(Boolean));
    return;
  }

  const admin = key.get() && t.type !== "anilist";
  // a show's episode catalogue lives in the log form; only its logged episodes are listed
  const list = t.list && t.list.label !== "episodes" && el("section", {},
    el("h3", { textContent: t.list.label }),
    el("ol", {}, ...t.list.entries.map((entry) => el("li", { textContent: entry }))));

  $("page").replaceChildren(...[
    el("h2", { textContent: t.title }),
    el("div", { className: "body info" },
      cover,
      el("div", {},
        t.subtitle && el("p", { textContent: t.subtitle }),
        ...(t.details || []).map(([label, value]) => el("p", { className: "date", textContent: `${label}: ${value}` })),
        t.url && el("a", { href: t.url, textContent: "source" }))),
    t.description && el("p", { textContent: t.description }),
    writing(t.id),
    subthreads(t),
    key.get() && NAMED.includes(t.type) && subthreadForm(t),
    list,
    el("h3", { textContent: "log" }),
    logList(t.logs, admin),
    admin && logForm(t),
    admin && deleteButton("remove this title", `/items/${t.id}`, () => { location.href = "media.html"; }),
  ].filter(Boolean)); // replaceChildren would print "undefined" or "false"
}

// The index covers your whole AniList list, not just the recent activity on the front page.
const LIST_QUERY = `
fragment entries on MediaListCollection {
  lists { entries { status progress media { id type format isAdult title { userPreferred } } } }
}
query ($userId: Int) {
  anime: MediaListCollection(userId: $userId, type: ANIME) { ...entries }
  manga: MediaListCollection(userId: $userId, type: MANGA) { ...entries }
}`;

const MEDIA_QUERY = `
query ($id: Int) {
  Media(id: $id) { id type isAdult description(asHtml: false) title { userPreferred } coverImage { large } }
}`;

async function anilist(query, variables) {
  const response = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`AniList returned ${response.status}`);
  return (await response.json()).data;
}

function titleFrom(media) {
  return {
    id: `anilist:${media.id}`,
    type: "anilist",
    title: media.title.userPreferred,
    cover: media.coverImage?.large,
    url: `https://anilist.co/${media.type.toLowerCase()}/${media.id}`,
    description: (media.description || "").replace(/<[^>]*>/g, ""),
    logs: [],
  };
}

async function loadIndex() {
  const { anime, manga } = await anilist(LIST_QUERY, { userId: USER_ID });
  for (const entry of [anime, manga].flatMap((c) => c.lists).flatMap((l) => l.entries)) {
    const { media, status, progress } = entry;
    if (media.isAdult || status === "PLANNING" || (status !== "COMPLETED" && !progress)) continue;
    const id = `anilist:${media.id}`;
    if (!titles.has(id)) titles.set(id, titleFrom(media));
    // tells an anime apart from the manga or novel with the same name
    titles.get(id).subtitle = (media.format || media.type).toLowerCase().replace(/_/g, " ");
  }
}

const GROUPS = { anilist: "anime & manga", show: "shows", album: "albums", vn: "visual novels", game: "games" };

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
  const show = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = all.filter((t) => words.every((word) => text.get(t).includes(word)));
    results.replaceChildren(...Object.entries(GROUPS).flatMap(([type, label]) => {
      const group = found.filter((t) => t.type === type);
      if (!group.length) return [];
      return [
        el("h3", { textContent: `${label} (${group.length})` }),
        el("ul", { className: "index" }, ...group.map((t) =>
          el("li", {}, el("a", { href: href(t.id), textContent: t.title }), t.subtitle ? ` · ${t.subtitle}` : ""))),
      ];
    }));
    $("status").textContent = found.length ? "" : "no matches";
  };
  search.oninput = show;
  $("page").replaceChildren(search, results);
  show();
}

const view = params.get("view");
function render() {
  if (section === "blog") renderBlog();
  else if (section === "home") renderHome();
  else if (view === "index") renderIndex();
  else if (thread) renderTitle();
  else showCards(logCards());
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
  if (view === "index") {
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
      if (anilistId && !titles.has(thread)) {
        const { Media } = await anilist(MEDIA_QUERY, { id: anilistId });
        if (!Media.isAdult) titles.set(thread, titleFrom(Media));
      }
    } catch (error) {
      console.error(error);
      problems.push("couldn't reach AniList");
    }
  }
  render();
  if (problems.length) $("status").textContent = problems.join(" · ");
  $("more").hidden = !more || Boolean(thread) || Boolean(view) || section !== "log";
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
