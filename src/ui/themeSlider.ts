import type { ResolvedTheme, ThemeChoice } from "./theme";

/** Left = moon (dark), centre = system default, right = sun (light). */
const ORDER: ThemeChoice[] = ["dark", "system", "light"];
const TAP_SLOP = 6;

export interface ThemeSliderHandle {
  /** Reflects the current choice and resolved theme in the control's state. */
  sync(choice: ThemeChoice, resolved: ResolvedTheme): void;
}

/**
 * Wires the three-position theme slider: drag left for dark, drag right for
 * light, tap (no drag) to return to the centred system default. Keyboard:
 * arrows move one step, Home/End jump to the ends, Enter/Space resets to system.
 */
export function setupThemeSlider(
  toggle: HTMLButtonElement,
  onSelect: (choice: ThemeChoice, announce: boolean) => void,
): ThemeSliderHandle {
  const track = toggle.querySelector<HTMLElement>(".theme-toggle-track");
  const knob = toggle.querySelector<HTMLElement>(".theme-toggle-knob");
  if (!track || !knob) throw new Error("Theme slider markup is incomplete");

  let current: ThemeChoice = "system";
  let drag: {
    pointerId: number;
    startX: number;
    startOffset: number;
    offset: number;
    moved: boolean;
  } | null = null;

  // Matches the CSS geometry: 68 px track, 24 px knob with a 3 px inset.
  const travel = (): number => Math.max(0, track.clientWidth - knob.offsetWidth - 6);
  const offsetFor = (choice: ThemeChoice): number =>
    (travel() * Math.max(0, ORDER.indexOf(choice))) / 2;
  const choiceFor = (offset: number): ThemeChoice => {
    const max = travel();
    if (max <= 0) return current;
    const index = Math.min(2, Math.max(0, Math.round((offset / max) * 2)));
    return ORDER[index];
  };

  toggle.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (toggle.disabled) return;
    const startOffset = offsetFor(current);
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startOffset,
      offset: startOffset,
      moved: false,
    };
    toggle.setPointerCapture(event.pointerId);
    toggle.classList.add("dragging");
    knob.style.transform = `translateX(${startOffset}px)`;
  });

  toggle.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) > TAP_SLOP) drag.moved = true;
    drag.offset = Math.min(travel(), Math.max(0, drag.startOffset + dx));
    knob.style.transform = `translateX(${drag.offset}px)`;
  });

  const finish = (event: PointerEvent, cancelled: boolean): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const state = drag;
    drag = null;
    if (toggle.hasPointerCapture(event.pointerId)) {
      toggle.releasePointerCapture(event.pointerId);
    }
    toggle.classList.remove("dragging");
    // Freeze the knob where the pointer left it, then let the CSS spring carry
    // it to the snapped position.
    knob.style.transform = `translateX(${state.offset}px)`;
    void knob.offsetWidth;
    knob.style.transform = "";
    if (cancelled) {
      toggle.dataset.mode = current;
      return;
    }
    const target: ThemeChoice = state.moved ? choiceFor(state.offset) : "system";
    onSelect(target, true);
  };

  toggle.addEventListener("pointerup", (event) => finish(event, false));
  toggle.addEventListener("pointercancel", (event) => finish(event, true));

  // Keyboard activation (Enter/Space) fires a click with detail 0. Pointer taps
  // were already resolved in pointerup, where a tap resets to system.
  toggle.addEventListener("click", (event) => {
    if (event.detail !== 0) return;
    onSelect("system", true);
  });

  toggle.addEventListener("keydown", (event) => {
    const index = Math.max(0, ORDER.indexOf(current));
    let next: ThemeChoice | null = null;
    if (event.key === "ArrowLeft") next = ORDER[Math.max(0, index - 1)];
    else if (event.key === "ArrowRight") next = ORDER[Math.min(2, index + 1)];
    else if (event.key === "Home") next = ORDER[0];
    else if (event.key === "End") next = ORDER[2];
    if (!next) return;
    event.preventDefault();
    onSelect(next, true);
  });

  return {
    sync(choice, resolved) {
      current = choice;
      toggle.dataset.mode = choice;
      toggle.setAttribute("aria-valuenow", String(Math.max(0, ORDER.indexOf(choice))));
      toggle.setAttribute(
        "aria-valuetext",
        choice === "system" ? `System (${resolved})` : choice === "light" ? "Light" : "Dark",
      );
      toggle.setAttribute(
        "aria-label",
        choice === "system"
          ? `Theme: following system (${resolved}). Drag left for dark, right for light, tap for system`
          : `Theme: ${choice}. Drag left for dark, right for light, tap for system`,
      );
      toggle.title =
        choice === "system"
          ? `Following the system preference (currently ${resolved}) — drag left for dark, right for light, tap for system`
          : `${choice === "light" ? "Light" : "Dark"} theme — drag left for dark, right for light, tap for system`;
    },
  };
}
