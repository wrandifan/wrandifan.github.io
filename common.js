export const API = ["localhost", "127.0.0.1"].includes(location.hostname)
  ? "http://127.0.0.1:8787"
  : "https://api.wrandi.fans";

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children.filter(Boolean));
  return node;
}

export const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD

export const key = {
  get: () => localStorage.getItem("mediaSession"),
  set: (value) => localStorage.setItem("mediaSession", value),
  clear: () => localStorage.removeItem("mediaSession"),
};

export async function api(path, { method = "GET", json, file } = {}) {
  const headers = {};
  if (key.get()) headers.Authorization = `Bearer ${key.get()}`;
  if (json) headers["Content-Type"] = "application/json";
  if (file) headers["Content-Type"] = file.type;
  const response = await fetch(API + path, { method, headers, body: json ? JSON.stringify(json) : file });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

// Post bodies are plain text. Blank lines split blocks; "## " is a heading, "> " a quote and
// ![name](url) an image. Three or more images in a row become a thumbnail gallery.
const IMAGE = /(!\[[^\]]*\]\(https?:\/\/[^\s)]+\))/;

function picture(markup) {
  const [, alt, src] = markup.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/);
  return el("a", { href: src, target: "_blank", rel: "noopener" }, el("img", { src, alt, className: "inline" }));
}

export function renderBody(body) {
  const nodes = [];
  let run = []; // images waiting to see how many come in a row
  const flush = () => {
    if (run.length >= 3) nodes.push(el("div", { className: "gallery" }, ...run.map(picture)));
    else nodes.push(...run.map((image) => el("figure", {}, picture(image))));
    run = [];
  };
  for (const block of body.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)) {
    const parts = block.split(new RegExp(IMAGE, "g"));
    if (parts.length > 1 && parts.every((part, i) => i % 2 || !part.trim())) {
      run.push(...parts.filter((_, i) => i % 2));
      continue;
    }
    flush();
    if (block.startsWith("## ")) nodes.push(el("h2", { textContent: block.slice(3) }));
    else if (block.startsWith("> ")) nodes.push(el("blockquote", { textContent: block.replace(/^> ?/gm, "") }));
    else nodes.push(el("p", {}, ...parts.map((part, i) => (i % 2 ? picture(part) : part))));
  }
  flush();
  return nodes;
}
