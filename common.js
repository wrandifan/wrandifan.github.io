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

// Post bodies are plain text: blank lines split paragraphs, ![name](url) is an image.
export function renderBody(body) {
  return body.split(/\n\s*\n/).map((block) => {
    const parts = block.split(/(!\[[^\]]*\]\(https?:\/\/[^\s)]+\))/);
    return el("p", {}, ...parts.map((part) => {
      const image = part.match(/^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/);
      return image ? el("img", { src: image[2], alt: image[1], className: "inline" }) : part;
    }));
  });
}
