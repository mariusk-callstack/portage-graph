// A small arrow-key picker for the terminal (no dependencies). Renders on stderr so stdout stays the command's result.
// Every line is cut to the terminal width: a line that wraps takes two rows, the redraw then moves up too few rows and
// leaves a stale copy of the list behind (two cursors, a list that seems to grow at the top).
import { emitKeypressEvents } from "node:readline";

export interface Choice { label: string; detail?: string; value: string }

const fit = (s: string, width: number) => (s.length <= width ? s : width <= 1 ? s.slice(0, width) : s.slice(0, width - 1) + "…");

/** Up/down (or j/k, or a number) to move, Enter to choose, Esc / q / Ctrl-C to cancel (rejects). */
export function select(title: string, choices: Choice[], initial = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin, out = process.stderr;
    let i = Math.max(0, Math.min(initial, choices.length - 1));
    let drawn = 0;
    const line = (c: Choice, on: boolean, width: number) => {
      const label = fit(c.label, width - 2);
      const detail = c.detail ? fit(`  ${c.detail}`, width - 2 - label.length) : "";
      return `${on ? "\x1b[36m❯\x1b[0m \x1b[1m" : "  "}${label}\x1b[0m${detail ? `\x1b[2m${detail}\x1b[0m` : ""}`;
    };
    const render = () => {
      const width = Math.max(20, (out.columns || 80) - 1);
      if (drawn) out.write(`\r\x1b[${drawn}A\x1b[0J`);
      const lines = [fit(title, width), ...choices.map((c, k) => line(c, k === i, width)), `\x1b[2m${fit("↑/↓ move · Enter build · Esc cancel", width)}\x1b[0m`];
      out.write(lines.join("\n") + "\n");
      drawn = lines.length;
    };
    const onResize = () => render();
    const done = (err?: Error) => {
      input.off("keypress", onKey);
      out.off("resize", onResize);
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      out.write(`\r\x1b[${drawn}A\x1b[0J\x1b[?25h`);
      if (err) reject(err); else { out.write(`${title} \x1b[36m${choices[i]!.label}\x1b[0m\n`); resolve(choices[i]!.value); }
    };
    const onKey = (s: string, key: { name?: string; ctrl?: boolean } = {}) => {
      if (key.ctrl && key.name === "c") return done(new Error("cancelled"));
      if (key.name === "escape" || s === "q") return done(new Error("cancelled"));
      if (key.name === "return" || key.name === "enter") return done();
      if (key.name === "up" || s === "k") i = (i - 1 + choices.length) % choices.length;
      else if (key.name === "down" || s === "j") i = (i + 1) % choices.length;
      else if (/^[1-9]$/.test(s) && Number(s) <= choices.length) i = Number(s) - 1;
      else return;
      render();
    };
    emitKeypressEvents(input);
    if (input.isTTY) input.setRawMode(true);
    input.resume();
    input.on("keypress", onKey);
    out.on("resize", onResize);
    out.write("\x1b[?25l");
    render();
  });
}
