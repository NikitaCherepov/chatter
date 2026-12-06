import {
  widgetJellyDeformation,
  type WidgetBounds,
} from "./widget-arrangement.ts";

const axes = ["left", "top", "width", "height"] as const;

/** Project the moving rectangle onto the widget's real CSS box. Only the transform
 * changes between layout commits, including when a dock or drop retargets the spring. */
export function createWidgetMotion(
  node: HTMLElement,
  initial: WidgetBounds,
  onRest: () => void,
) {
  let base = initial;
  let target = initial;
  let current = { ...initial };
  const speed = { left: 0, top: 0, width: 0, height: 0 };
  let frame = 0;
  let lastTime = 0;
  let jelly = false;

  function paint() {
    const dx = current.left - base.left + (current.width - base.width) / 2;
    const dy = current.top - base.top + (current.height - base.height) / 2;
    const shape = widgetJellyDeformation(
      speed.left + speed.width / 2,
      speed.top + speed.height / 2,
      jelly,
    );
    const sx =
      (Math.max(1, current.width) / Math.max(1, base.width)) * shape.scaleX;
    const sy =
      (Math.max(1, current.height) / Math.max(1, base.height)) * shape.scaleY;
    node.style.transform = `translate3d(${dx}px,${dy}px,0) rotate(${shape.rotate}deg) scale(${sx},${sy})`;
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function finish() {
    current = { ...target };
    for (const axis of axes) speed[axis] = 0;
    if (axes.every((axis) => current[axis] === base[axis]))
      node.style.transform = "";
    else paint();
  }

  function tick(time: number) {
    frame = 0;
    // Substep long frames so the spring stays stable across display refresh rates.
    const elapsed = Math.min(64, Math.max(0, time - lastTime));
    const steps = Math.max(1, Math.ceil(elapsed / 8));
    const dt = elapsed / steps / 1000;
    lastTime = time;
    for (let step = 0; step < steps; step++) {
      for (const axis of axes) {
        speed[axis] +=
          ((target[axis] - current[axis]) * 840 - speed[axis] * 43) * dt;
        current[axis] += speed[axis] * dt;
      }
    }
    if (
      axes.every(
        (axis) =>
          Math.abs(current[axis] - target[axis]) < 0.1 &&
          Math.abs(speed[axis]) < 2,
      )
    ) {
      finish();
      onRest();
    } else {
      paint();
      frame = requestAnimationFrame(tick);
    }
  }

  return {
    move(
      nextBase: WidgetBounds,
      nextTarget: WidgetBounds,
      reduced: boolean,
      deform: boolean,
    ) {
      const rebased = axes.some((axis) => base[axis] !== nextBase[axis]);
      base = nextBase;
      target = nextTarget;
      // Keep the release deformation until the same spring comes to rest.
      jelly = deform || (!!frame && jelly);
      if (
        reduced ||
        (!frame && axes.every((axis) => current[axis] === target[axis]))
      ) {
        stop();
        finish();
        return false;
      }
      if (rebased) paint();
      if (!frame) {
        lastTime = performance.now();
        frame = requestAnimationFrame(tick);
      }
      return true;
    },
    stop,
  };
}
