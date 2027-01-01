// Dark mode for every page. Follows the device until you pick one with the button.
(() => {
  const root = document.documentElement;
  const saved = () => localStorage.getItem("theme");
  const system = matchMedia("(prefers-color-scheme: dark)");
  let button;
  const apply = () => {
    const dark = (saved() || (system.matches ? "dark" : "light")) === "dark";
    root.dataset.theme = dark ? "dark" : "light";
    button?.setAttribute("aria-checked", String(dark));
  };
  apply(); // runs in <head>, so a dark page never flashes white first
  system.addEventListener("change", apply);
  addEventListener("storage", apply); // other open tabs follow
  addEventListener("DOMContentLoaded", () => {
    button = document.createElement("button");
    button.type = "button";
    button.id = "theme";
    button.setAttribute("role", "switch"); // drawn as a switch in theme.css
    button.textContent = "dark";
    button.onclick = () => {
      localStorage.setItem("theme", root.dataset.theme === "dark" ? "light" : "dark");
      apply();
    };
    document.body.append(button);
    apply();
  });
})();
