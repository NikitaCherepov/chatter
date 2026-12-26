import {
  widgetJellyDeformation,
  type WidgetBounds,
} from "./widget-arrangement.ts";

const axes = ["x", "y", "width", "height"] as const;
const follow = { stiffness: 840, damping: 43 };
type Spring = typeof follow & { clamp?: boolean };

function centered({ left, top, width, height }: WidgetBounds) {
  return { x: left + width / 2, y: top + height / 2, width, height };
}

/** Project the moving rectangle onto the widget's real CSS box. Only the transform
 * changes between layout commits, including when a dock or drop retargets the spring. */
export function createWidgetMotion(
  node: HTMLElement,
  initial: WidgetBounds,
  onRest: () => void,
  onScale?: (x: number, y: number, width: number) => void,
) {
  let base = centered(initial);
  let target = base;
  let current = { ...base };
  const speed = { x: 0, y: 0, width: 0, height: 0 };
  let spring: Spring = follow;
  let frame = 0;
  let lastTime = 0;
  let jelly = false;

  function paint() {
    // The desktop plane already applies the target position. Keep the spring
    // relative to that target so changing surfaces preserves the current shape.
    const tx = target.x - base.x, ty = target.y - base.y;
    node.style.translate = tx || ty ? `${tx}px ${ty}px` : "";
    const dx = current.x - target.x;
    const dy = current.y - target.y;
    const shape = widgetJellyDeformation(speed.x, speed.y, jelly);
    const sx =
      (Math.max(1, current.width) / Math.max(1, base.width)) * shape.scaleX;
    const sy =
      (Math.max(1, current.height) / Math.max(1, base.height)) * shape.scaleY;
    node.style.transform = `translate3d(${dx}px,${dy}px,0) rotate(${shape.rotate}deg) scale(${sx},${sy})`;
    onScale?.(sx, sy, current.width);
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function finish() {
    current = { ...target };
    for (const axis of axes) speed[axis] = 0;
    if (axes.every((axis) => current[axis] === base[axis])) {
      node.style.translate = "";
      node.style.transform = "";
    } else paint();
  }

  function tick(time: number) {
    frame = 0;
    // Substep long frames so the spring stays stable across display refresh rates.
    const elapsed = Math.min(64, Math.max(0, time - lastTime));
    const steps = Math.max(1, Math.ceil(elapsed / 8));
    const dt = elapsed / steps / 1000;
    const { stiffness, damping, clamp } = spring;
    lastTime = time;
    for (let step = 0; step < steps; step++) {
      for (const axis of axes) {
        const distance = target[axis] - current[axis];
        speed[axis] += (distance * stiffness - speed[axis] * damping) * dt;
        current[axis] += speed[axis] * dt;
        if (clamp && distance * (target[axis] - current[axis]) <= 0) {
          current[axis] = target[axis];
          speed[axis] = 0;
        }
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
    // Shift both ends of a running spring so the cursor never cancels a dock transition.
    follow(left: number, top: number) {
      const x = left + target.width / 2, y = top + target.height / 2;
      current.x += x - target.x;
      current.y += y - target.y;
      target = { ...target, x, y };
      paint();
    },
    move(
      nextBase: WidgetBounds,
      nextTarget: WidgetBounds,
      reduced: boolean,
      deform: boolean,
      landing?: Spring,
    ) {
      const previous = base;
      base = centered(nextBase);
      target = nextTarget === nextBase ? base : centered(nextTarget);
      // Releasing over the same slot or refining its bounds must not accelerate
      // an in-flight transition. A new landing explicitly changes the spring.
      if (landing || !frame || !jelly) spring = landing ?? follow;
      if (landing) {
        // Start all four axes together so a flick cannot bend the landing path.
        stop();
        for (const axis of axes) speed[axis] = 0;
      }
      const rebased = axes.some((axis) => previous[axis] !== base[axis]);
      // Only a continuous drag carries its deformation into the next frame.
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
