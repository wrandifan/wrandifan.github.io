// The sidebar is a wheel, tucked off the left edge until the mouse goes there (see media.css).
const nav = document.querySelector(".side");
const tabs = [...nav.querySelectorAll("a")];
const wide = matchMedia("(min-width: 701px)"); // phones keep a plain row of tabs
let turn = Math.max(0, tabs.findIndex((tab) => tab.hasAttribute("aria-current")));

function place() {
  nav.classList.toggle("wheel", wide.matches);
  const count = tabs.length;
  tabs.forEach((tab, i) => {
    if (!wide.matches) {
      tab.removeAttribute("style");
      return;
    }
    // distance from the middle slot, wrapped into -2..3 for six tabs
    const d = ((((i - turn + 2) % count) + count) % count) - 2;
    const jumped = Math.abs(d - Number(tab.dataset.d ?? d)) > 1; // moving end to end: don't slide across
    tab.style.transition = jumped ? "none" : "";
    // tabs stay level; their positions follow a half circle, 30 degrees apart
    const angle = ((d - 0.5) * 30 * Math.PI) / 180;
    tab.style.transform = `translate(${(10 * Math.cos(angle) - 1.8).toFixed(2)}rem, ${(d - 0.5) * 4.6}rem)`;
    tab.dataset.d = d;
  });
}

const rotate = (step) => {
  turn = (turn + step + tabs.length) % tabs.length;
  place();
};

let last = 0;
nav.addEventListener("wheel", (event) => {
  if (!wide.matches) return;
  event.preventDefault(); // turn the wheel, not the page
  if (event.timeStamp - last < 120 || !event.deltaY) return;
  last = event.timeStamp;
  rotate(Math.sign(event.deltaY));
}, { passive: false });

// drag it round with the mouse or a finger
let from = null;
let dragged = false;
nav.addEventListener("pointerdown", (event) => {
  from = event.clientY;
  dragged = false;
});
addEventListener("pointermove", (event) => {
  if (!wide.matches || from === null) return;
  const moved = from - event.clientY;
  if (Math.abs(moved) < 50) return;
  from = event.clientY;
  dragged = true;
  rotate(Math.sign(moved));
});
for (const end of ["pointerup", "pointercancel"]) addEventListener(end, () => { from = null; });
// letting go after a drag shouldn't open the tab under the pointer
nav.addEventListener("click", (event) => { if (dragged) event.preventDefault(); });
for (const tab of tabs) tab.draggable = false;

// tabbing through with the keyboard brings each one to the middle
tabs.forEach((tab, i) => tab.addEventListener("focus", () => {
  if (tab.matches(":focus-visible")) { turn = i; place(); }
}));

wide.addEventListener("change", place);
place();
