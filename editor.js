// Everything that needs the key: logging in, writing, uploading, adding titles.
import { $, el, api, key, today, renderBody } from "./common.js";

const VERBS = { album: "listened", show: "watched", vn: "completed", game: "played" };

// Runs a request, shows any error next to the control, reloads on success.
function run(button, message, task, done = () => location.reload()) {
  return async (event) => {
    event?.preventDefault();
    button.disabled = true;
    message.textContent = "working...";
    try {
      const result = await task();
      message.textContent = "";
      done(result);
    } catch (error) {
      message.textContent = error.message;
    }
    button.disabled = false;
  };
}

export function loginForm() {
  if (key.get()) {
    key.clear();
    location.reload();
    return;
  }
  const input = el("input", { type: "password", placeholder: "key", required: true, autocomplete: "current-password" });
  const button = el("button", { textContent: "log in" });
  const message = el("span", { className: "message" });
  const form = el("form", {}, input, button, message);
  form.onsubmit = run(button, message, async () => {
    key.set(input.value);
    try {
      await api("/auth");
    } catch (error) {
      key.clear();
      throw error;
    }
  });
  $("tools").replaceChildren(form);
  input.focus();
}

export function editPost(container, thread, post) {
  const title = el("input", { value: post?.title || "", placeholder: "title", required: true });
  const body = el("textarea", { value: post?.body || "", rows: 14, required: true, placeholder: "write here. paste or drop images." });
  const picker = el("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple: true });
  const preview = el("div", { className: "preview" });
  const message = el("span", { className: "message" });
  const save = el("button", { textContent: "save" });
  const cancel = el("button", { textContent: "cancel", type: "button" });
  const form = el("form", { className: "editor" }, title, body, picker, el("div", {}, save, cancel, message), preview);

  let dirty = false;
  const refresh = () => preview.replaceChildren(...renderBody(body.value));
  const changed = () => { dirty = true; refresh(); };
  const warn = (event) => { if (dirty) event.preventDefault(); };
  addEventListener("beforeunload", warn);

  async function upload(files) {
    for (const file of files) {
      message.textContent = `uploading ${file.name}...`;
      try {
        const { url } = await api("/images", { method: "POST", file });
        body.setRangeText(`\n\n![${file.name.replace(/[\[\]]/g, "")}](${url})\n\n`, body.selectionStart, body.selectionEnd, "end");
        message.textContent = "";
        changed();
      } catch (error) {
        message.textContent = error.message;
      }
    }
  }

  title.oninput = changed;
  body.oninput = changed;
  picker.onchange = () => upload(picker.files);
  body.onpaste = (event) => {
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    upload(event.clipboardData.files);
  };
  body.ondrop = (event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    upload(event.dataTransfer.files);
  };
  cancel.onclick = () => { dirty = false; location.reload(); };
  form.onsubmit = run(save, message, async () => {
    const json = { thread, title: title.value, body: body.value, date: post?.date || today() };
    await api(post ? `/posts/${post.id}` : "/posts", { method: post ? "PUT" : "POST", json });
    dirty = false;
  });

  refresh();
  container.replaceChildren(form);
}

export function deleteButton(label, path, after) {
  const message = el("span", { className: "message" });
  const button = el("button", { textContent: label, type: "button" });
  const remove = run(button, message, () => api(path, { method: "DELETE" }), after);
  button.onclick = () => { if (confirm(`${label}?`)) remove(); };
  return el("span", {}, button, message);
}

export function logForm(item) {
  const date = el("input", { type: "date", value: today(), required: true });
  const action = el("input", { value: VERBS[item.type], required: true });
  const episode = item.type === "show" && el("select", {},
    el("option", { value: "", textContent: "whole show" }),
    ...(item.list?.entries || []).map((entry) => el("option", { value: entry.split(" · ")[0], textContent: entry })));
  const button = el("button", { textContent: "log it" });
  const message = el("span", { className: "message" });
  const form = el("form", {}, date, action, episode, button, message);
  form.onsubmit = run(button, message, () =>
    api("/logs", { method: "POST", json: { thread: item.id, date: date.value, action: action.value, episode: episode?.value } }));
  return form;
}

export function addForm() {
  const type = el("select", {},
    ...[["album", "album"], ["show", "show"], ["vn", "visual novel"], ["game", "game"]]
      .map(([value, textContent]) => el("option", { value, textContent })));
  const query = el("input", { placeholder: "title to search for", required: true });
  const date = el("input", { type: "date", value: today(), required: true });
  const action = el("input", { value: VERBS.album, required: true });
  const search = el("button", { textContent: "search" });
  const manual = el("button", { textContent: "add without metadata", type: "button" });
  const message = el("span", { className: "message" });
  const results = el("div");
  const form = el("form", {}, type, query, date, action, search, manual, message);
  type.onchange = () => { action.value = VERBS[type.value]; results.replaceChildren(); };

  const add = (button, extra) => run(button, message,
    () => api("/items", { method: "POST", json: { type: type.value, date: date.value, action: action.value, ...extra } }),
    ({ id }) => { location.href = `media.html?t=${id}`; });

  manual.onclick = () => { if (query.value.trim()) add(manual, { title: query.value.trim() })(); };
  form.onsubmit = run(search, message,
    () => api(`/search?type=${type.value}&q=${encodeURIComponent(query.value)}`),
    (found) => {
      results.replaceChildren(...found.map((match) => {
        const button = el("button", { textContent: match.label, type: "button", className: "result" });
        button.onclick = add(button, { sourceId: match.id });
        return button;
      }));
      if (!found.length) message.textContent = "no matches";
    });

  return el("details", {}, el("summary", { textContent: "add media" }), form, results);
}
