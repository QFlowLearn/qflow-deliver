import type { QtiAttemptStateV1 } from "@longsightgroup/qti3-core";

type Player = {
  serialize(): QtiAttemptStateV1 | undefined;
  restore(state: QtiAttemptStateV1): void;
};
type Point = { x: number; y: number };
export function sourcePoint(
  x: number,
  y: number,
  box: DOMRectReadOnly,
  width: number,
  height: number,
) {
  return {
    x: Math.round(((x - box.left) * width) / box.width),
    y: Math.round(((y - box.top) * height) / box.height),
  };
}
export function measure(a: Point, b: Point, pixels: number) {
  if (!Number.isFinite(pixels) || pixels <= 0) throw Error("Missing calibration");
  return Math.hypot(a.x - b.x, a.y - b.y) / pixels;
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, css = "", text = "") {
  const el = document.createElement(tag);
  el.style.cssText = css;
  el.textContent = text;
  return el;
}
function attach(parent: HTMLElement, ...children: HTMLElement[]) {
  for (const child of children) parent.appendChild(child);
}
function button(label: string, action: () => void) {
  const b = node(
    "button",
    "color:inherit;background:transparent;border:1px solid currentColor;border-radius:6px;padding:.35em .65em;cursor:pointer",
    label,
  );
  b.type = "button";
  b.onclick = action;
  return b;
}
const row = "display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin:.5rem 0";
function pane(surface: HTMLElement, title: string) {
  const box = node("div", "min-width:0");
  const controls = node("div", row);
  const port = node(
    "div",
    "max-height:55vh;overflow:auto;overscroll-behavior:contain;position:relative",
  );
  port.tabIndex = 0;
  port.role = "region";
  port.setAttribute("aria-label", title);
  const plane = node("div", "position:relative;width:100%");
  surface.style.cssText +=
    ";display:block;width:100%;max-width:none;max-inline-size:none;inline-size:100%;padding:0;border:none";
  attach(plane, surface);
  attach(port, plane);
  attach(box, controls, port);
  const scale = node("output");
  let zoom = 1;
  function resize(n: number) {
    zoom = n;
    plane.style.width = n * 100 + "%";
    scale.value = n * 100 + "%";
    less.disabled = n === 1;
    more.disabled = n === 6;
  }
  const less = button("−", () => change(zoom - 1)),
    more = button("+", () => change(zoom + 1));
  less.setAttribute("aria-label", "Zoom out · " + title);
  more.setAttribute("aria-label", "Zoom in · " + title);
  function change(n: number) {
    resize(n);
    api.sync?.(n);
  }
  attach(controls, node("strong", "margin-right:auto", title), less, scale, more);
  resize(1);
  const api = {
    port,
    plane,
    box,
    resize,
    sync: undefined as undefined | ((n: number) => void),
    zoom: () => zoom,
  };
  return api;
}

export function visualViewer(root: HTMLElement, xml: string, player: Player, notify: () => void) {
  if (!xml.includes("qflow-figure-")) return;
  const body = new DOMParser()
    .parseFromString(xml, "application/xml")
    .querySelector("qti-item-body");
  const config = body?.querySelector('p[class^="qflow-figure-"]');
  const interaction = body?.querySelector(
    "qti-select-point-interaction,qti-hotspot-interaction,qti-graphic-gap-match-interaction",
  );
  const object = interaction?.querySelector("object");
  const id = interaction?.getAttribute("response-identifier");
  if (
    !config ||
    !object ||
    !id ||
    body?.querySelectorAll(
      "qti-select-point-interaction,qti-hotspot-interaction,qti-graphic-gap-match-interaction",
    ).length !== 1
  )
    return;
  const width = Number(object.getAttribute("width")),
    height = Number(object.getAttribute("height"));
  if (!(width > 0 && height > 0)) return;
  const [, , layout, link, scale, unit] = config.getAttribute("class")!.split("-");
  const pixels = Number(scale?.replace("_", "."));
  const comparison = body.querySelector(".qflow-reference");
  const history: QtiAttemptStateV1[] = [];
  let previous = player.serialize();
  let summary: HTMLOutputElement | undefined, undo: HTMLButtonElement | undefined;
  function update() {
    const state = player.serialize();
    if (!state) return;
    const answer = state.responses[id!];
    if (previous && JSON.stringify(previous.responses[id!]) !== JSON.stringify(answer)) {
      history.push(previous);
      if (history.length > 50) history.shift();
    }
    previous = state;
    if (undo) undo.disabled = !history.length;
    const value = Array.isArray(answer)
      ? answer.join(" · ")
      : typeof answer === "string"
        ? answer
        : "";
    if (summary) summary.value = value ? "Selected · " + value : "No selection";
  }
  function install() {
    const surface = root.querySelector<HTMLElement>(
      ".qti3-point-surface,.qti3-hotspot-surface,.qti3-graphic-gap-match-surface",
    );
    if (!surface || surface.closest("[data-figure-viewer]")) return;
    const image = surface.querySelector<HTMLImageElement>("img");
    if (!image) return;
    const container = node("div", "min-width:0;width:100%;margin-block:.75rem");
    container.dataset.figureViewer = "true";
    surface.parentNode!.insertBefore(container, surface);
    const grid = node(
      "div",
      "display:grid;gap:1rem;align-items:start;grid-template-columns:" +
        (layout === "stack" ? "minmax(0,1fr)" : "repeat(auto-fit,minmax(min(100%,16rem),1fr))"),
    );
    const tools = node("div", row);
    const main = pane(surface, config!.textContent?.trim() || "Response");
    const ref = root.querySelector<HTMLImageElement>(".qflow-reference img");
    const other = ref
      ? pane(ref, comparison?.querySelector("strong")?.textContent ?? "Reference")
      : null;
    const status = node("output");
    const caption = root.querySelector<HTMLElement>('p[class^="qflow-figure-"]');
    if (caption) caption.hidden = true;
    if (other) {
      const original = root.querySelector<HTMLElement>(".qflow-reference");
      if (original) original.hidden = true;
      attach(grid, other.box);
      const linked = button("Link views", () => {
        setLinked(!linkedNow);
      });
      let linkedNow = false;
      function sync(a: typeof main, b: typeof main) {
        const x = a.port.scrollLeft,
          y = a.port.scrollTop;
        if (Math.abs(x - b.port.scrollLeft) > 1) b.port.scrollLeft = x;
        if (Math.abs(y - b.port.scrollTop) > 1) b.port.scrollTop = y;
      }
      function setLinked(active: boolean) {
        linkedNow = active;
        linked.setAttribute("aria-pressed", String(active));
        linked.textContent = active ? "Unlink views" : "Link views";
        main.sync = active ? other!.resize : undefined;
        other!.sync = active ? main.resize : undefined;
        if (active) {
          other!.resize(main.zoom());
          sync(main, other!);
        }
      }
      main.port.onscroll = () => {
        if (linkedNow) sync(main, other);
      };
      other.port.onscroll = () => {
        if (linkedNow) sync(other, main);
      };
      if (link === "linked") {
        linked.disabled = true;
        attach(tools, linked);
        const ready = () => {
          if (!image.complete || !ref!.complete) return;
          linked.disabled = ![image, ref!].every(
            (img) => img.naturalWidth === width && img.naturalHeight === height,
          );
          setLinked(!linked.disabled);
          if (linked.disabled)
            status.value = "Image dimensions differ. Linked navigation unavailable.";
        };
        image.addEventListener("load", ready);
        ref!.addEventListener("load", ready);
        ready();
      } else attach(tools, node("span", "", "Alignment unknown"));
    }
    attach(grid, main.box);
    attach(
      tools,
      button("Reset view", () => {
        for (const view of [main, other])
          if (view) {
            view.resize(1);
            view.port.scrollTo(0, 0);
          }
      }),
    );
    if (Number.isFinite(pixels) && pixels > 0 && unit) {
      const marks = node(
        "div",
        "position:absolute;inset:0;pointer-events:none;cursor:crosshair;background:transparent",
      );
      marks.hidden = true;
      attach(main.plane, marks);
      let points: Point[] = [];
      function mark(point: Point) {
        if (points.length === 2) {
          points = [];
          marks.replaceChildren();
        }
        points.push(point);
        attach(
          marks,
          node(
            "span",
            "position:absolute;transform:translate(-50%,-50%);background:#fbbf24;border:2px solid black;width:14px;height:14px;border-radius:50%;left:" +
              (point.x / width) * 100 +
              "%;top:" +
              (point.y / height) * 100 +
              "%",
          ),
        );
        status.value =
          points.length === 2
            ? measure(points[0], point, pixels).toFixed(2) + " " + unit
            : "Select the second point";
      }
      marks.onclick = (e) =>
        mark(sourcePoint(e.clientX, e.clientY, image.getBoundingClientRect(), width, height));
      const coordinates = node("div", row);
      const inputs = [width, height].map((max, i) => {
        const input = node(
          "input",
          "width:6em;color:CanvasText;background:Canvas;border:1px solid;padding:.3em",
        );
        input.type = "number";
        input.min = "0";
        input.max = String(max);
        input.required = true;
        input.placeholder = i ? "Y" : "X";
        input.setAttribute("aria-label", "Ruler " + input.placeholder);
        return input;
      });
      attach(
        coordinates,
        ...inputs,
        button("Mark", () => {
          if (inputs.every((i) => i.reportValidity()))
            mark({ x: inputs[0].valueAsNumber, y: inputs[1].valueAsNumber });
        }),
        button("Clear marks", () => {
          marks.replaceChildren();
          points = [];
          status.value = "";
        }),
      );
      coordinates.style.display = "none";
      const ruler = button("Practice ruler", () => {
        marks.hidden = !marks.hidden;
        marks.style.pointerEvents = marks.hidden ? "none" : "auto";
        surface.inert = !marks.hidden;
        coordinates.style.display = marks.hidden ? "none" : "flex";
        ruler.setAttribute("aria-pressed", String(!marks.hidden));
        ruler.textContent = marks.hidden ? "Practice ruler" : "Finish measuring";
      });
      const calibrate = () => {
        ruler.disabled = image.naturalWidth !== width || image.naturalHeight !== height;
      };
      image.addEventListener("load", calibrate);
      calibrate();
      attach(tools, ruler, coordinates);
    } else attach(tools, node("span", "", "Scale unknown"));
    for (const img of [image, ref])
      if (img) {
        const missing = () => {
          status.value = "Image unavailable. Contact your instructor.";
          if (img === image) surface.inert = true;
        };
        img.addEventListener("error", missing);
        if (img.complete && !img.naturalWidth) missing();
      }
    undo = button("Undo selection", () => {
      const state = history.pop();
      if (!state) return;
      previous = state;
      player.restore(state);
      notify();
      update();
    });
    summary = node("output");
    const footer = node("div", row);
    attach(footer, undo, summary);
    if (
      surface.classList.contains("qti3-point-surface") &&
      interaction?.getAttribute("max-choices") === "1"
    ) {
      const precise = node("details");
      const label = node("summary", "cursor:pointer", "Set coordinates");
      const inputs = [width, height].map((max, i) => {
        const field = node(
          "input",
          "width:6em;border:1px solid;padding:.3em;color:CanvasText;background:Canvas",
        );
        field.type = "number";
        field.required = true;
        field.min = "0";
        field.max = String(max);
        field.placeholder = i ? "Y" : "X";
        field.setAttribute("aria-label", "Point " + field.placeholder);
        return field;
      });
      const commit = button("Place point", () => {
        if (
          !inputs.every((field) => field.reportValidity()) ||
          surface.inert ||
          surface.matches(":disabled")
        )
          return;
        const state = player.serialize();
        if (!state) return;
        const interactionStates = { ...state.interactionStates };
        delete interactionStates[id!];
        player.restore({
          ...state,
          interactionStates,
          responses: { ...state.responses, [id!]: inputs.map((i) => i.valueAsNumber).join(" ") },
          validationMessages: [],
        });
        notify();
        update();
      });
      attach(precise, label, ...inputs, commit);
      attach(footer, precise);
    }
    attach(container, tools, status, grid, footer);
    update();
  }
  const observer = new MutationObserver(install);
  observer.observe(root, { childList: true, subtree: true });
  root.addEventListener("qti-statechange", update, true);
  install();
  return () => {
    observer.disconnect();
    root.removeEventListener("qti-statechange", update, true);
  };
}
